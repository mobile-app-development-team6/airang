import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { ActivitiesModule } from '../activities/activities.module.js';
import { StoryPlaybackController } from './story-playback.controller.js';
import { StoryPlaybackService } from './story-playback.service.js';
@Module({
  imports: [AuthModule, FamilyModule, ActivitiesModule],
  controllers: [StoryPlaybackController],
  providers: [StoryPlaybackService],
})
export class StoryPlaybackModule {}
