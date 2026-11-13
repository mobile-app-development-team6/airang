import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../auth/service-key.guard.js';
import { VOICE_PROVIDER } from '../provider/voice-provider.js';
import type { VoiceProvider } from '../provider/voice-provider.js';
import { STORY_WRITER } from '../short-stories/story-writer.js';
import type { StoryWriter } from '../short-stories/story-writer.js';

export const SERVICE_NAME = 'airang-ai';
export const CONTRACT_VERSION = 'v1';

@Controller()
export class HealthController {
  constructor(
    @Inject(VOICE_PROVIDER) private readonly provider: VoiceProvider,
    @Inject(STORY_WRITER) private readonly writer: StoryWriter,
  ) {}

  /** Process liveness only. Says nothing about the voice provider. */
  @Public()
  @Get('health')
  check() {
    return { status: 'ok', service: SERVICE_NAME };
  }

  /** Lets the backend confirm its key and see whether the audio and stories will be real. */
  @Get('status')
  status() {
    return {
      service: SERVICE_NAME,
      contractVersion: CONTRACT_VERSION,
      voiceProvider: this.provider.name,
      simulated: this.provider.simulated,
      storyWriter: this.writer.name,
    };
  }
}
