import { Controller, Get, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { audioAddressProblem, audioLinkHost } from '../audio/audio-address.js';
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
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /**
   * Process liveness, and one fact anyone on the team may need without the
   * key: whether the voices heard right now are placeholder tones. It does not
   * say that the provider is reachable.
   */
  @Public()
  @Get('health')
  check() {
    return {
      status: 'ok',
      service: SERVICE_NAME,
      simulated: this.provider.simulated,
    };
  }

  /**
   * Lets the backend confirm its key and see whether the audio and stories
   * will be real, and whether a story job can work at all: the host that the
   * audio links carry has to be in the backend's AI_AUDIO_HOSTS.
   */
  @Get('status')
  status() {
    const audioBaseUrl = this.config.getOrThrow<string>(
      'AUDIO_PUBLIC_BASE_URL',
    );
    const problem = audioAddressProblem(audioBaseUrl);
    const refused =
      problem !== null &&
      !this.config.getOrThrow<boolean>('ALLOW_LOCAL_AUDIO_LINKS');
    return {
      service: SERVICE_NAME,
      contractVersion: CONTRACT_VERSION,
      voiceProvider: this.provider.name,
      simulated: this.provider.simulated,
      storyWriter: this.writer.name,
      audioLinks: {
        host: audioLinkHost(audioBaseUrl),
        storyJobs: refused ? 'refused' : 'accepted',
        problem,
      },
    };
  }
}
