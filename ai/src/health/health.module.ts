import { Module } from '@nestjs/common';
import { VoiceProviderModule } from '../provider/voice-provider.module.js';
import { StoryWriterModule } from '../short-stories/story-writer.module.js';
import { HealthController } from './health.controller.js';
import { KeepAwakeService } from './keep-awake.js';

@Module({
  imports: [VoiceProviderModule, StoryWriterModule],
  controllers: [HealthController],
  providers: [KeepAwakeService],
})
export class HealthModule {}
