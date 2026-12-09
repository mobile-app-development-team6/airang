/**
 * The only place the service talks to a voice vendor.
 * Swapping the vendor means adding one implementation of VoiceProvider.
 */

export const VOICE_PROVIDER = Symbol('VOICE_PROVIDER');

export type VoiceProviderName = 'disabled' | 'mock' | 'elevenlabs';

export type ProviderErrorCode =
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'AUTH_FAILED'
  /** The account has no credits or voice slots left. */
  | 'QUOTA_EXCEEDED'
  | 'INVALID_SAMPLE'
  | 'INVALID_TEXT'
  | 'VOICE_NOT_FOUND';

const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set([
  'UNAVAILABLE',
  'TIMEOUT',
  'RATE_LIMITED',
]);

/** The message is only the code, so a vendor response or key can never leak through it. */
export class ProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    /** Whether sending the same request again can succeed. */
    public readonly retryable: boolean = RETRYABLE.has(code),
    /** How long the vendor asked us to wait before the next attempt, if it said. */
    public readonly retryAfterMs?: number,
  ) {
    super(code);
    this.name = 'ProviderError';
  }
}

export interface CloneVoiceInput {
  /** Shown in the vendor's console. Must not contain personal data. */
  label: string;
  sample: Buffer;
  sampleContentType: 'audio/wav';
}

export interface SynthesizeInput {
  text: string;
  providerVoiceId: string;
  /** 1.0 is the voice's normal pace. */
  speed?: number;
}

export interface SynthesizedAudio {
  audio: Buffer;
  contentType: 'audio/wav' | 'audio/mpeg';
  durationMs: number;
}

export interface VoiceProvider {
  readonly name: VoiceProviderName;
  /** True when the audio is a placeholder and not a real cloned voice. */
  readonly simulated: boolean;
  /**
   * Identifies what turns text into sound. Cached audio is keyed by it, so
   * changing the model must change this value.
   */
  readonly model: string;
  /**
   * True when findVoices asks a vendor that keeps every voice it was given.
   * False when there is no such list to ask: an empty answer then does not
   * say that the voice does not exist.
   */
  readonly keepsVoices: boolean;

  /** Creates a voice from a recording and returns the vendor's id for it. */
  cloneVoice(input: CloneVoiceInput): Promise<{ providerVoiceId: string }>;

  /** Resolves once the voice no longer exists, including when it never did. */
  deleteVoice(providerVoiceId: string): Promise<void>;

  /**
   * The vendor's ids of the voices that were created with this label. Empty
   * when there is none, and when the vendor keeps no list.
   * It lets the service find a voice again after losing its own record of it.
   */
  findVoices(label: string): Promise<string[]>;

  /** Reads one piece of text in the given voice. */
  synthesize(input: SynthesizeInput): Promise<SynthesizedAudio>;
}

export const SPEED_MIN = 0.7;
export const SPEED_MAX = 1.2;

/** Shared input checks, so every provider rejects the same requests. */
export function assertSynthesizeInput(input: SynthesizeInput): void {
  const speed = input.speed ?? 1;
  if (
    typeof input.text !== 'string' ||
    !input.text.trim() ||
    !Number.isFinite(speed) ||
    speed < SPEED_MIN ||
    speed > SPEED_MAX
  ) {
    throw new ProviderError('INVALID_TEXT');
  }
}
