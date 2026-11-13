import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module.js';
import { VoiceProviderModule } from '../provider/voice-provider.module.js';
import { StoryJobsController } from './story-jobs.controller.js';
import { StoryJobsService } from './story-jobs.service.js';

@Module({
  imports: [VoiceProviderModule, AudioModule],
  controllers: [StoryJobsController],
  providers: [StoryJobsService],
})
export class StoryJobsModule {}
