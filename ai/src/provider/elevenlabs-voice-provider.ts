import { pcmToWav, readWavInfo, WavFormatError } from '../audio/wav.js';
import { assertSynthesizeInput, ProviderError } from './voice-provider.js';
import type {
  CloneVoiceInput,
  SynthesizedAudio,
  SynthesizeInput,
  VoiceProvider,
} from './voice-provider.js';

export const ELEVENLABS_DEFAULT_BASE_URL = 'https://api.elevenlabs.io';
// Chosen by ear among five models reading in a cloned voice: it counted half
// the characters of the vendor's default and read at the slowest pace.
export const ELEVENLABS_DEFAULT_MODEL = 'eleven_v4_turbo';

// Raw 16-bit mono samples, which every plan can ask for. We add the WAV header
// ourselves, so the length of a clip is exact.
const OUTPUT_FORMAT = 'pcm_24000';
const SAMPLE_RATE = 24000;

// Ids go into the request path, so anything that is not a plain id never leaves.
const VOICE_ID = /^[A-Za-z0-9]{1,64}$/;
const VENDOR_CODE = /^[a-z0-9_]{1,64}$/;

/**
 * The longest clip a text of this length can honestly need. Korean came back
 * at 0.12 to 0.2 seconds a character at the normal pace; this allows three
 * times the slowest of that and two seconds on top, so a slow reading passes
 * and only a runaway clip is refused. Seen once: 28 seconds for 15 characters.
 */
export function maxClipMs(characters: number, speed = 1): number {
  return Math.round((2000 + 600 * characters) / speed);
}

/**
 * The shortest clip that can hold a text of this length. Korean came back at
 * 5.4 to 8.7 characters a second; this allows 25 a second, three times the
 * fastest of that, and never less than 150 ms. A few milliseconds of sound
 * for a whole sentence is an answer that was cut off, or one that was not
 * audio at all, and used to be handed to the app as the sentence.
 */
export function minClipMs(characters: number, speed = 1): number {
  return Math.round(Math.max(150, 40 * characters) / speed);
}

type Operation = 'cloneVoice' | 'deleteVoice' | 'findVoices' | 'synthesize';

export interface ElevenLabsOptions {
  apiKey: string;
  modelId?: string;
  baseUrl?: string;
  /** Applies to one request, including reading its answer. */
  timeoutMs?: number;
  /**
   * For the requests that make nothing: listing and deleting voices. They
   * answer within a second, and a story waits behind them.
   */
  lookupTimeoutMs?: number;
  /** Replaced in tests. */
  fetchFn?: typeof fetch;
  /** Receives one line per failed request. It never holds the key or the vendor's text. */
  log?: (message: string) => void;
}

/**
 * The identifiers ElevenLabs puts in the `detail` of a refusal, each '' when
 * missing. `status` names the exact case, `code` a wider one, `type` the family:
 * `{ type: 'not_found', code: 'voice_not_found', status: 'voice_does_not_exist' }`.
 */
export interface VendorFailure {
  status: string;
  code: string;
  type: string;
}

// The plan does not cover the request: no credits, no free voice slot, or a
// feature the plan lacks. Asking again cannot help until the plan changes.
const PLAN_LIMIT = new Set([
  'quota_exceeded',
  'voice_limit_reached',
  'can_not_use_instant_voice_cloning',
  'paid_plan_required',
  'payment_required',
]);
const NO_SUCH_VOICE = new Set(['voice_not_found', 'voice_does_not_exist']);

/**
 * Says which of our error codes a failed request becomes. The identifiers are
 * trusted over the http status, which ElevenLabs sets to 400 for a missing
 * plan, a missing voice, and a malformed key alike.
 */
export function toProviderError(
  operation: Operation,
  status: number,
  vendor: Partial<VendorFailure> = {},
  retryAfterMs?: number,
): ProviderError {
  const named = (names: Set<string>) =>
    [vendor.status, vendor.code, vendor.type].some(
      (id) => id !== undefined && names.has(id),
    );
  if (status === 402 || named(PLAN_LIMIT)) {
    return new ProviderError('QUOTA_EXCEEDED');
  }
  // Listing names no voice, so there is no voice it could be missing.
  if (operation !== 'findVoices' && (status === 404 || named(NO_SUCH_VOICE))) {
    return new ProviderError('VOICE_NOT_FOUND');
  }
  if (
    status === 401 ||
    status === 403 ||
    vendor.type === 'authentication_error'
  ) {
    return new ProviderError('AUTH_FAILED');
  }
  if (status === 408) return new ProviderError('TIMEOUT');
  if (status === 429) {
    return new ProviderError('RATE_LIMITED', true, retryAfterMs);
  }
  if (status >= 500) {
    return new ProviderError('UNAVAILABLE', true, retryAfterMs);
  }
  // What is left is a request the vendor will refuse every time.
  // A refusal that names the model is about ELEVENLABS_MODEL, not about the
  // sentence: reported as "invalid text" it would send someone to the story.
  // The exact identifiers were never observed, so any that names a model counts.
  if (
    [vendor.status, vendor.code, vendor.type].some(
      (id) => id !== undefined && /(^|_)model(_|$)/.test(id),
    )
  ) {
    return new ProviderError('UNAVAILABLE', false);
  }
  if (operation === 'cloneVoice') return new ProviderError('INVALID_SAMPLE');
  if (operation === 'synthesize') return new ProviderError('INVALID_TEXT');
  return new ProviderError('UNAVAILABLE', false);
}

/** The longest wait a Retry-After header can ask for. A story is waiting. */
export const RETRY_AFTER_MAX_MS = 30000;

/**
 * Reads Retry-After, which is a number of seconds or a date. Undefined when
 * it is missing or not understood.
 */
export function retryAfterMsOf(
  value: string | null,
  nowMs: number = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const text = value.trim();
  const ms = /^\d{1,9}$/.test(text)
    ? Number(text) * 1000
    : Date.parse(text) - nowMs;
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.min(ms, RETRY_AFTER_MAX_MS);
}

/** Reads the identifiers in `detail` without trusting the shape of the answer. */
async function vendorFailureOf(response: Response): Promise<VendorFailure> {
  let detail: Record<string, unknown> = {};
  try {
    const body = (await response.json()) as { detail?: unknown } | null;
    if (typeof body?.detail === 'object' && body.detail !== null) {
      detail = body.detail as Record<string, unknown>;
    }
  } catch {
    // not JSON
  }
  const id = (value: unknown) =>
    typeof value === 'string' && VENDOR_CODE.test(value) ? value : '';
  return {
    status: id(detail.status),
    code: id(detail.code),
    type: id(detail.type),
  };
}

/**
 * Clones a family member's voice and reads sentences in it through ElevenLabs.
 * Every call costs the account something: a voice slot for a clone, characters
 * for a sentence, including a sentence whose clip is refused here. Nothing here
 * retries; the callers decide that.
 */
export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly name = 'elevenlabs';
  readonly simulated = false;
  readonly keepsVoices = true;
  readonly model: string;

  private readonly apiKey: string;
  private readonly modelId: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly lookupTimeoutMs: number;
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
    this.lookupTimeoutMs = Math.min(
      options.lookupTimeoutMs ?? 10000,
      this.timeoutMs,
    );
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
    // A view of the same bytes: the Blob makes the only copy of the sample.
    const { buffer, byteOffset, byteLength } = input.sample;
    form.set(
      'files',
      new Blob(
        [new Uint8Array(buffer as ArrayBuffer, byteOffset, byteLength)],
        {
          type: input.sampleContentType,
        },
      ),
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

  /**
   * Reads the account's whole voice list and keeps the voices with this exact
   * name. The label never leaves: the request names no voice.
   */
  async findVoices(label: string): Promise<string[]> {
    const response = await this.send('findVoices', 'GET', '/v1/voices');
    let listed: unknown;
    try {
      listed = ((await response.json()) as { voices?: unknown } | null)?.voices;
    } catch {
      // reported below
    }
    if (!Array.isArray(listed)) {
      // Saying "none" here could make a caller clone a second voice, or report
      // a voice as gone while the vendor still has it.
      this.log('elevenlabs findVoices failed: answer has no voice list');
      throw new ProviderError('UNAVAILABLE');
    }
    return listed
      .filter(
        (voice): voice is { voice_id: string; name: string } =>
          typeof voice === 'object' &&
          voice !== null &&
          (voice as { name?: unknown }).name === label &&
          typeof (voice as { voice_id?: unknown }).voice_id === 'string' &&
          VOICE_ID.test((voice as { voice_id: string }).voice_id),
      )
      .map((voice) => voice.voice_id);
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
    const durationMs = readWavInfo(audio).durationMs;
    if (durationMs > maxClipMs(input.text.length, speed)) {
      // A well-formed answer that is not the sentence. Playing it to a child is
      // worse than paying for another attempt, which usually comes back right.
      this.log(
        `elevenlabs synthesize failed: clip is ${(durationMs / 1000).toFixed(1)} s` +
          ` for ${input.text.length} characters -> UNAVAILABLE`,
      );
      throw new ProviderError('UNAVAILABLE');
    }
    if (durationMs < minClipMs(input.text.length, speed)) {
      // The other way round: the sentence cannot have been said in that time.
      this.log(
        `elevenlabs synthesize failed: clip is ${durationMs} ms` +
          ` for ${input.text.length} characters -> UNAVAILABLE`,
      );
      throw new ProviderError('UNAVAILABLE');
    }
    return { audio, contentType: 'audio/wav', durationMs };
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
        // The key travels in a header, so it must never follow a redirect to
        // another address.
        redirect: 'error',
        signal: AbortSignal.timeout(
          operation === 'findVoices' || operation === 'deleteVoice'
            ? this.lookupTimeoutMs
            : this.timeoutMs,
        ),
      });
    } catch (error) {
      throw this.transportError(operation, error);
    }
    if (response.ok) return response;

    const vendor = await vendorFailureOf(response);
    const failure = toProviderError(
      operation,
      response.status,
      vendor,
      retryAfterMsOf(response.headers.get('retry-after')),
    );
    const vendorCode = vendor.status || vendor.code || vendor.type;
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
