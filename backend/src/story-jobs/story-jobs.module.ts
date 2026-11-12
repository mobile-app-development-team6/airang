import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { AiModule } from '../ai/ai.module.js';
import { StoryJobsService } from './story-jobs.service.js';
import { StoryJobsController } from './story-jobs.controller.js';
@Module({
  imports: [AuthModule, FamilyModule, AiModule],
  providers: [StoryJobsService],
  controllers: [StoryJobsController],
  exports: [StoryJobsService],
})
export class StoryJobsModule {}
