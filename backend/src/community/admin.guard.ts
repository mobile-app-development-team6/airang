import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { AuthRequest } from '../auth/auth.guard.js';
import { ReviewModerationService } from './moderation.service.js';
@Injectable()
export class CommunityAdminGuard implements CanActivate {
  constructor(
    @Inject(ReviewModerationService)
    private readonly service: ReviewModerationService,
  ) {}
  async canActivate(context: ExecutionContext) {
    const p = context.switchToHttp().getRequest<AuthRequest>().principal;
    await this.service.requireAdmin(p.user.id);
    return true;
  }
}
