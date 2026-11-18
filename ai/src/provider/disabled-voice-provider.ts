import { ProviderError } from './voice-provider.js';
import type { SynthesizedAudio, VoiceProvider } from './voice-provider.js';

/** Used when no provider is configured. Fails loudly instead of pretending to work. */
export class DisabledVoiceProvider implements VoiceProvider {
  readonly name = 'disabled';
  readonly simulated = false;
  readonly model = 'none';

  cloneVoice(): Promise<{ providerVoiceId: string }> {
    return Promise.reject(new ProviderError('UNAVAILABLE', false));
  }

  deleteVoice(): Promise<void> {
    return Promise.reject(new ProviderError('UNAVAILABLE', false));
  }

  /** There is no vendor to ask, so there is nothing to find. */
  findVoices(): Promise<string[]> {
    return Promise.resolve([]);
  }

  synthesize(): Promise<SynthesizedAudio> {
    return Promise.reject(new ProviderError('UNAVAILABLE', false));
  }
}
