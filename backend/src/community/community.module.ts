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
@Module({
  imports: [AuthModule, FamilyModule, MediaModule],
  controllers: [CommunityController, SharingController, ReviewFeedController],
  providers: [CommunityService, SharingService, ReviewFeedService],
  exports: [CommunityService],
})
export class CommunityModule {}
