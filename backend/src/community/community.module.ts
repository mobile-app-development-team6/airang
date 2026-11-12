import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { CommunityController } from './community.controller.js';
import { CommunityService } from './community.service.js';
@Module({
  imports: [AuthModule, FamilyModule],
  controllers: [CommunityController],
  providers: [CommunityService],
  exports: [CommunityService],
})
export class CommunityModule {}
