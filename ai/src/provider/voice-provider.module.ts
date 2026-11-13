import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DisabledVoiceProvider } from './disabled-voice-provider.js';
import { MockVoiceProvider } from './mock-voice-provider.js';
import { VOICE_PROVIDER } from './voice-provider.js';
import type { VoiceProvider, VoiceProviderName } from './voice-provider.js';

/** env.validation.ts has already rejected unknown names and a production mock. */
export function createVoiceProvider(
  name: VoiceProviderName,
  mockSynthesisDelayMs = 0,
): VoiceProvider {
  return name === 'mock'
    ? new MockVoiceProvider(mockSynthesisDelayMs)
    : new DisabledVoiceProvider();
}

@Module({
  providers: [
    {
      provide: VOICE_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createVoiceProvider(
          config.getOrThrow<VoiceProviderName>('VOICE_PROVIDER'),
          config.getOrThrow<number>('MOCK_SYNTHESIS_DELAY_MS'),
        ),
    },
  ],
  exports: [VOICE_PROVIDER],
})
export class VoiceProviderModule {}
