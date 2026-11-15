import { pcmToWav, readWavInfo, WavFormatError } from '../audio/wav.js';
import { assertSynthesizeInput, ProviderError } from './voice-provider.js';
import type {
  CloneVoiceInput,
  SynthesizedAudio,
  SynthesizeInput,
  VoiceProvider,
} from './voice-provider.js';

export const ELEVENLABS_DEFAULT_BASE_URL = 'https://api.elevenlabs.io';
export const ELEVENLABS_DEFAULT_MODEL = 'eleven_multilingual_v2';

// Raw 16-bit mono samples, which every plan can ask for. We add the WAV header
// ourselves, so the length of a clip is exact.
const OUTPUT_FORMAT = 'pcm_24000';
const SAMPLE_RATE = 24000;

// Ids go into the request path, so anything that is not a plain id never leaves.
const VOICE_ID = /^[A-Za-z0-9]{1,64}$/;
const VENDOR_CODE = /^[a-z0-9_]{1,64}$/;

type Operation = 'cloneVoice' | 'deleteVoice' | 'synthesize';

export interface ElevenLabsOptions {
  apiKey: string;
  modelId?: string;
  baseUrl?: string;
  /** Applies to one request, including reading its answer. */
  timeoutMs?: number;
  /** Replaced in tests. */
  fetchFn?: typeof fetch;
  /** Receives one line per failed request. It never holds the key or the vendor's text. */
  log?: (message: string) => void;
}

/**
 * Says which of our error codes a failed request becomes. `vendorCode` is the
 * short identifier ElevenLabs puts in `detail.status`, or '' when there is none.
 */
export function toProviderError(
  operation: Operation,
  status: number,
  vendorCode: string,
): ProviderError {
  // Credits or voice slots ran out. Asking again cannot help until the plan changes.
  if (vendorCode === 'quota_exceeded' || vendorCode === 'voice_limit_reached') {
    return new ProviderError('QUOTA_EXCEEDED');
  }
  if (
    status === 404 ||
    vendorCode === 'voice_not_found' ||
    vendorCode === 'voice_does_not_exist'
  ) {
    return new ProviderError('VOICE_NOT_FOUND');
  }
  if (status === 401 || status === 403) return new ProviderError('AUTH_FAILED');
  if (status === 408) return new ProviderError('TIMEOUT');
  if (status === 429) return new ProviderError('RATE_LIMITED');
  if (status >= 500) return new ProviderError('UNAVAILABLE');
  // What is left is a request the vendor will refuse every time.
  if (operation === 'cloneVoice') return new ProviderError('INVALID_SAMPLE');
  if (operation === 'synthesize') return new ProviderError('INVALID_TEXT');
  return new ProviderError('UNAVAILABLE', false);
}

/** Reads `detail.status` without trusting the shape of the answer. */
async function vendorCodeOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      detail?: { status?: unknown; code?: unknown } | unknown;
    };
    const detail = body?.detail as { status?: unknown; code?: unknown };
    const code = detail?.status ?? detail?.code;
    return typeof code === 'string' && VENDOR_CODE.test(code) ? code : '';
  } catch {
    return '';
  }
}

/**
 * Clones a family member's voice and reads sentences in it through ElevenLabs.
 * Every call costs the account something: a voice slot for a clone, characters
 * for a sentence. Nothing here retries; the callers decide that.
 */
export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly name = 'elevenlabs';
  readonly simulated = false;
  readonly model: string;

  private readonly apiKey: string;
  private readonly modelId: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly log: (message: string) => void;

  constructor(options: ElevenLabsOptions) {
    this.apiKey = options.apiKey;
    this.modelId = options.modelId ?? ELEVENLABS_DEFAULT_MODEL;
    this.baseUrl = (options.baseUrl ?? ELEVENLABS_DEFAULT_BASE_URL).replace(
      /\/+$/,
      '',
    );
    this.timeoutMs = options.timeoutMs ?? 30000;
    this.fetchFn = options.fetchFn ?? fetch;
    this.log = options.log ?? (() => undefined);
    // Cached audio is keyed by this, so a new model or format makes new clips.
    this.model = `${this.modelId}/${OUTPUT_FORMAT}`;
  }

  async cloneVoice(
    input: CloneVoiceInput,
  ): Promise<{ providerVoiceId: string }> {
    const form = new FormData();
    form.set('name', input.label);
    form.set(
      'files',
      new Blob([new Uint8Array(input.sample)], {
        type: input.sampleContentType,
      }),
      'sample.wav',
    );
    const response = await this.send('cloneVoice', 'POST', '/v1/voices/add', {
      body: form,
    });

    let voiceId: unknown;
    let needsVerification: unknown;
    try {
      const body = (await response.json()) as Record<string, unknown>;
      voiceId = body.voice_id;
      needsVerification = body.requires_verification;
    } catch {
      // reported below
    }
    if (typeof voiceId !== 'string' || !VOICE_ID.test(voiceId)) {
      this.log('elevenlabs cloneVoice failed: answer has no voice id');
      throw new ProviderError('UNAVAILABLE', false);
    }
    if (needsVerification === true) {
      // The voice exists but cannot speak until its owner passes a check we
      // cannot run. Leaving it behind would hold a voice slot for nothing.
      await this.deleteVoice(voiceId).catch(() => undefined);
      this.log('elevenlabs cloneVoice failed: voice needs verification');
      throw new ProviderError('UNAVAILABLE', false);
    }
    return { providerVoiceId: voiceId };
  }

  async deleteVoice(providerVoiceId: string): Promise<void> {
    // An id the vendor could never have issued is a voice that does not exist.
    if (!VOICE_ID.test(providerVoiceId)) return;
    try {
      const response = await this.send(
        'deleteVoice',
        'DELETE',
        `/v1/voices/${providerVoiceId}`,
      );
      await response.arrayBuffer().catch(() => undefined);
    } catch (error) {
      if (error instanceof ProviderError && error.code === 'VOICE_NOT_FOUND') {
        return;
      }
      throw error;
    }
  }

  async synthesize(input: SynthesizeInput): Promise<SynthesizedAudio> {
    assertSynthesizeInput(input);
    if (!VOICE_ID.test(input.providerVoiceId)) {
      throw new ProviderError('VOICE_NOT_FOUND');
    }
    const speed = input.speed ?? 1;
    const response = await this.send(
      'synthesize',
      'POST',
      `/v1/text-to-speech/${input.providerVoiceId}?output_format=${OUTPUT_FORMAT}`,
      {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: input.text,
          model_id: this.modelId,
          // Without this the voice keeps the settings stored with it.
          ...(speed === 1 ? {} : { voice_settings: { speed } }),
        }),
      },
    );

    let received: Buffer;
    try {
      received = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw this.transportError('synthesize', error);
    }
    const audio = this.toWav(received);
    return {
      audio,
      contentType: 'audio/wav',
      durationMs: readWavInfo(audio).durationMs,
    };
  }

  /** Accepts raw samples, or a WAV file in case the vendor sends one. */
  private toWav(received: Buffer): Buffer {
    if (received.toString('latin1', 0, 4) === 'RIFF') {
      try {
        if (readWavInfo(received).durationMs > 0) return received;
      } catch (error) {
        if (!(error instanceof WavFormatError)) throw error;
      }
    } else if (received.length >= 2 && received.length % 2 === 0) {
      return pcmToWav(received, SAMPLE_RATE);
    }
    // Cut short or not audio at all. The next attempt may get the whole clip.
    this.log('elevenlabs synthesize failed: answer is not usable audio');
    throw new ProviderError('UNAVAILABLE');
  }

  private async send(
    operation: Operation,
    method: string,
    path: string,
    init: { headers?: Record<string, string>; body?: BodyInit } = {},
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers: { ...init.headers, 'xi-api-key': this.apiKey },
        body: init.body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw this.transportError(operation, error);
    }
    if (response.ok) return response;

    const vendorCode = await vendorCodeOf(response);
    const failure = toProviderError(operation, response.status, vendorCode);
    this.log(
      `elevenlabs ${operation} failed: http ${response.status}` +
        `${vendorCode ? ` ${vendorCode}` : ''} -> ${failure.code}`,
    );
    return Promise.reject(failure);
  }

  /** The request never got an answer: it timed out or the connection failed. */
  private transportError(operation: Operation, error: unknown): ProviderError {
    const timedOut =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError');
    const failure = new ProviderError(timedOut ? 'TIMEOUT' : 'UNAVAILABLE');
    this.log(`elevenlabs ${operation} failed: no answer -> ${failure.code}`);
    return failure;
  }
}
