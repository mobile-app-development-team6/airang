import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DisabledVoiceProvider } from './disabled-voice-provider.js';
import { ElevenLabsVoiceProvider } from './elevenlabs-voice-provider.js';
import type { ElevenLabsOptions } from './elevenlabs-voice-provider.js';
import { MockVoiceProvider } from './mock-voice-provider.js';
import { VOICE_PROVIDER } from './voice-provider.js';
import type { VoiceProvider, VoiceProviderName } from './voice-provider.js';

/**
 * env.validation.ts has already rejected unknown names, a production mock, and
 * elevenlabs without a key.
 */
export function createVoiceProvider(
  name: VoiceProviderName,
  mockSynthesisDelayMs = 0,
  elevenLabs?: ElevenLabsOptions,
  mockFailText = '',
): VoiceProvider {
  if (name === 'mock') {
    return new MockVoiceProvider(mockSynthesisDelayMs, mockFailText);
  }
  if (name === 'elevenlabs') {
    if (!elevenLabs) throw new Error('ElevenLabs settings are missing');
    return new ElevenLabsVoiceProvider(elevenLabs);
  }
  return new DisabledVoiceProvider();
}

@Module({
  providers: [
    {
      provide: VOICE_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const name = config.getOrThrow<VoiceProviderName>('VOICE_PROVIDER');
        const logger = new Logger('VoiceProvider');
        return createVoiceProvider(
          name,
          config.getOrThrow<number>('MOCK_SYNTHESIS_DELAY_MS'),
          name === 'elevenlabs'
            ? {
                apiKey: config.getOrThrow<string>('ELEVENLABS_API_KEY'),
                modelId: config.getOrThrow<string>('ELEVENLABS_MODEL'),
                baseUrl: config.getOrThrow<string>('ELEVENLABS_BASE_URL'),
                timeoutMs: config.getOrThrow<number>('ELEVENLABS_TIMEOUT_MS'),
                log: (message) => logger.warn(message),
              }
            : undefined,
          config.getOrThrow<string>('MOCK_FAIL_TEXT'),
        );
      },
    },
  ],
  exports: [VOICE_PROVIDER],
})
export class VoiceProviderModule {}
