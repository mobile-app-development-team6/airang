import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { CommunityController } from './community.controller.js';
import { CommunityService } from './community.service.js';
import { MediaModule } from '../media/media.module.js';
import { SharingController } from './sharing.controller.js';
import { SharingService } from './sharing.service.js';
import { ReviewFeedController } from './feed.controller.js';
import { ReviewFeedService } from './feed.service.js';
import { ReviewInteractionsController } from './interactions.controller.js';
import { ReviewInteractionsService } from './interactions.service.js';
import {
  ReviewModerationController,
  ReviewReportController,
} from './moderation.controller.js';
import { ReviewModerationService } from './moderation.service.js';
import { CommunityAdminGuard } from './admin.guard.js';
@Module({
  imports: [AuthModule, FamilyModule, MediaModule],
  controllers: [
    CommunityController,
    SharingController,
    ReviewFeedController,
    ReviewInteractionsController,
    ReviewModerationController,
    ReviewReportController,
  ],
  providers: [
    CommunityService,
    SharingService,
    ReviewFeedService,
    ReviewInteractionsService,
    ReviewModerationService,
    CommunityAdminGuard,
  ],
  exports: [CommunityService],
})
export class CommunityModule {}
