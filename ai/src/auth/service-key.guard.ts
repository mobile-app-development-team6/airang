import { createHash, timingSafeEqual } from 'node:crypto';
import {
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

const IS_PUBLIC = 'airang:isPublic';

/** Marks a route that may be called without the service key. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

// Comparing fixed-size digests keeps the check constant-time for any input length.
const digest = (value: string) => createHash('sha256').update(value).digest();

@Injectable()
export class ServiceKeyGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.expected = digest(config.getOrThrow<string>('AI_SERVICE_KEY'));
  }

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;

    const header = context.switchToHttp().getRequest<Request>()
      .headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Service key required',
      });
    }
    if (!timingSafeEqual(digest(header.slice(7)), this.expected)) {
      throw new UnauthorizedException({
        code: 'AUTH_FAILED',
        message: 'Invalid service key',
      });
    }
    return true;
  }
}
