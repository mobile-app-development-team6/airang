import { createHash, randomUUID } from 'node:crypto';
import { readWavInfo, toneWav, WavFormatError } from '../audio/wav.js';
import { assertSynthesizeInput, ProviderError } from './voice-provider.js';
import type {
  CloneVoiceInput,
  SynthesizedAudio,
  SynthesizeInput,
  VoiceProvider,
} from './voice-provider.js';

export type MockOperation =
  'cloneVoice' | 'deleteVoice' | 'findVoices' | 'synthesize';

export interface MockCall {
  operation: MockOperation;
  label?: string;
  providerVoiceId?: string;
  text?: string;
  speed?: number;
}

const MS_PER_CHARACTER = 90;
const MIN_DURATION_MS = 300;

const MOCK_VOICE_ID = /^mock_[0-9a-f]{32}$/;

/**
 * Development and test stand-in. It does not clone anyone's voice:
 * every "voice" is a tone at its own pitch.
 * Any well-formed id can speak, so ids stored by the service still work after
 * a restart. Labels and deletions are remembered only until the process ends.
 * It is never chosen as a fallback when a real provider fails.
 */
export class MockVoiceProvider implements VoiceProvider {
  readonly name = 'mock';
  readonly simulated: boolean = true;
  readonly model: string = 'mock-tone-v1';
  /** Its list is this process's memory, which a restart empties. */
  readonly keepsVoices: boolean = false;

  /** Every call that reached the provider, including the ones that failed. */
  readonly calls: MockCall[] = [];

  private readonly deleted = new Set<string>();
  /** Voices made by this instance, by label, like the list a vendor keeps. */
  private readonly labels = new Map<string, string[]>();

  /**
   * @param synthesisDelayMs how long each sentence takes, to stand in for the
   *   second or two a real provider needs. Zero answers at once.
   */
  constructor(
    private readonly synthesisDelayMs = 0,
    /**
     * Sentences holding this text fail, every time, so that a story comes out
     * partly made. Empty fails nothing.
     */
    private readonly failText = '',
  ) {}

  private readonly failures = new Map<MockOperation, ProviderError[]>();

  /** Makes the next `times` calls of an operation fail with the given error. */
  failNext(operation: MockOperation, error: ProviderError, times = 1): void {
    const queue = this.failures.get(operation) ?? [];
    for (let count = 0; count < times; count += 1) queue.push(error);
    this.failures.set(operation, queue);
  }

  callCount(operation: MockOperation): number {
    return this.calls.filter((call) => call.operation === operation).length;
  }

  private begin(call: MockCall): void {
    this.calls.push(call);
    const failure = this.failures.get(call.operation)?.shift();
    if (failure) throw failure;
  }

  async cloneVoice(
    input: CloneVoiceInput,
  ): Promise<{ providerVoiceId: string }> {
    this.begin({ operation: 'cloneVoice', label: input.label });
    try {
      readWavInfo(input.sample);
    } catch (error) {
      if (error instanceof WavFormatError) {
        throw new ProviderError('INVALID_SAMPLE');
      }
      throw error;
    }
    const providerVoiceId = `mock_${randomUUID().replaceAll('-', '')}`;
    this.labels.set(input.label, [
      ...(this.labels.get(input.label) ?? []),
      providerVoiceId,
    ]);
    return { providerVoiceId };
  }

  async findVoices(label: string): Promise<string[]> {
    this.begin({ operation: 'findVoices', label });
    return (this.labels.get(label) ?? []).filter((id) => !this.deleted.has(id));
  }

  async deleteVoice(providerVoiceId: string): Promise<void> {
    this.begin({ operation: 'deleteVoice', providerVoiceId });
    this.deleted.add(providerVoiceId);
  }

  async synthesize(input: SynthesizeInput): Promise<SynthesizedAudio> {
    const speed = input.speed ?? 1;
    this.begin({
      operation: 'synthesize',
      providerVoiceId: input.providerVoiceId,
      text: input.text,
      speed,
    });
    assertSynthesizeInput(input);
    if (
      !MOCK_VOICE_ID.test(input.providerVoiceId) ||
      this.deleted.has(input.providerVoiceId)
    ) {
      throw new ProviderError('VOICE_NOT_FOUND');
    }
    if (this.synthesisDelayMs > 0) {
      await new Promise((resolve) =>
        setTimeout(resolve, this.synthesisDelayMs),
      );
    }
    // Not retryable: the same text would fail again.
    if (this.failText && input.text.includes(this.failText)) {
      throw new ProviderError('INVALID_TEXT');
    }

    // Longer text and slower speed give a longer clip, like real speech.
    const durationMs = Math.max(
      MIN_DURATION_MS,
      Math.round((input.text.trim().length * MS_PER_CHARACTER) / speed),
    );
    // Each voice gets its own pitch, so two voices are told apart by ear and by bytes.
    const pitch =
      180 +
      (createHash('sha256').update(input.providerVoiceId).digest()[0] % 24) *
        10;
    const audio = toneWav(durationMs, pitch);
    return {
      audio,
      contentType: 'audio/wav',
      durationMs: readWavInfo(audio).durationMs,
    };
  }
}
