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
export const keyDigest = (value: string) =>
  createHash('sha256').update(value).digest();

export interface ServiceKeyProblem {
  code: 'AUTH_REQUIRED' | 'AUTH_FAILED';
  message: string;
}

/**
 * Why an Authorization header does not hold the service key, or null when it
 * does. Used by the guard, and before that by the check that keeps a request
 * body from being read at all (configure-app.ts).
 */
export function serviceKeyProblem(
  header: string | undefined,
  expected: Buffer,
): ServiceKeyProblem | null {
  if (!header?.startsWith('Bearer ')) {
    return { code: 'AUTH_REQUIRED', message: 'Service key required' };
  }
  if (!timingSafeEqual(keyDigest(header.slice(7)), expected)) {
    return { code: 'AUTH_FAILED', message: 'Invalid service key' };
  }
  return null;
}

@Injectable()
export class ServiceKeyGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.expected = keyDigest(config.getOrThrow<string>('AI_SERVICE_KEY'));
  }

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;

    const problem = serviceKeyProblem(
      context.switchToHttp().getRequest<Request>().headers.authorization,
      this.expected,
    );
    if (problem) throw new UnauthorizedException(problem);
    return true;
  }
}
