import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createLimiter } from '../common/limiter.js';
import type { Limiter } from '../common/limiter.js';
import { withRetry } from '../common/retry.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/database.js';
import {
  ProviderError,
  SPEED_MAX,
  SPEED_MIN,
  VOICE_PROVIDER,
} from '../provider/voice-provider.js';
import type { VoiceProvider } from '../provider/voice-provider.js';
import { VoiceRecovery } from '../voices/voice-recovery.js';
import { VoiceRepository } from '../voices/voice.repository.js';
import { AudioCache } from './audio-cache.js';

/** Retries after the first failure, with the wait doubling each time. */
export const SYNTHESIS_RETRIES = 3;
/** The same for finding a voice again at the provider, which makes nothing. */
export const LOOKUP_RETRIES = 2;

export type SentenceAudioErrorCode =
  | ProviderError['code']
  | 'VOICE_NOT_READY'
  | 'VOICE_PROVIDER_CHANGED'
  | 'INTERNAL_ERROR';

export class SentenceAudioError extends Error {
  constructor(public readonly code: SentenceAudioErrorCode) {
    super(code);
    this.name = 'SentenceAudioError';
  }
}

export interface SentenceAudioRequest {
  /** The service's own voice id, as returned by POST /v1/voices. */
  voiceId: string;
  text: string;
  /** 1.0 when omitted. */
  speed?: number;
}

export interface SentenceAudio {
  cacheKey: string;
  fileName: string;
  contentType: string;
  durationMs: number;
  /** True when no provider call was made for this request. */
  cached: boolean;
}

const EXTENSIONS: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
};

/** Line breaks and repeated spaces do not change how a sentence is read. */
const normalize = (text: string) =>
  text.normalize('NFC').replace(/\s+/g, ' ').trim();

/**
 * Turns one sentence into audio, once. The same sentence in the same voice at
 * the same speed is served from the cache, across stories and across requests.
 */
@Injectable()
export class SentenceAudioService {
  private readonly voices: VoiceRepository;
  private readonly recovery: VoiceRecovery;
  private readonly limit: Limiter;
  private readonly retryBaseMs: number;
  /** Sentences being generated right now, so a duplicate request joins instead of calling again. */
  private readonly running = new Map<string, Promise<SentenceAudio>>();

  constructor(
    @Inject(DATABASE) db: Database,
    @Inject(VOICE_PROVIDER) private readonly provider: VoiceProvider,
    @Inject(AudioCache) private readonly cache: AudioCache,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.voices = new VoiceRepository(db);
    this.limit = createLimiter(config.getOrThrow<number>('TTS_CONCURRENCY'));
    this.retryBaseMs = config.getOrThrow<number>('TTS_RETRY_BASE_MS');
    // The first job after a restart looks its voices up at the provider. One
    // answer that went wrong there would fail every sentence of the story.
    this.recovery = new VoiceRecovery(db, provider, {
      recordsDurable: config.getOrThrow<boolean>('VOICE_RECORDS_DURABLE'),
      retries: LOOKUP_RETRIES,
      retryBaseMs: this.retryBaseMs,
    });
  }

  /** What identifies a clip. A new model, voice, speed, or text gives a new key. */
  cacheKey(voiceId: string, text: string, speed = 1): string {
    return createHash('sha256')
      .update(
        [
          this.provider.name,
          this.provider.model,
          voiceId,
          speed,
          normalize(text),
        ].join('\n'),
      )
      .digest('hex');
  }

  async synthesize(request: SentenceAudioRequest): Promise<SentenceAudio> {
    const text = normalize(request.text ?? '');
    const speed = request.speed ?? 1;
    if (
      !text ||
      !Number.isFinite(speed) ||
      speed < SPEED_MIN ||
      speed > SPEED_MAX
    ) {
      throw new SentenceAudioError('INVALID_TEXT');
    }
    try {
      // A voice this service lost track of is looked up at the provider first.
      await this.recovery.find(request.voiceId);
    } catch (error) {
      throw new SentenceAudioError(
        error instanceof ProviderError ? error.code : 'INTERNAL_ERROR',
      );
    }
    const providerVoiceId = this.usableVoice(request.voiceId);

    const cacheKey = this.cacheKey(request.voiceId, text, speed);
    const hit = this.cache.get(cacheKey);
    if (hit) return { ...this.describe(hit), cached: true };

    const running = this.running.get(cacheKey);
    if (running) return running;

    const task = this.generate(
      request.voiceId,
      providerVoiceId,
      text,
      speed,
      cacheKey,
    ).finally(() => this.running.delete(cacheKey));
    this.running.set(cacheKey, task);
    return task;
  }

  /** Returns the provider's id for a voice that may be used right now. */
  private usableVoice(voiceId: string): string {
    const voice = this.voices.get(voiceId);
    if (!voice || voice.status !== 'ready' || !voice.providerVoiceId) {
      throw new SentenceAudioError('VOICE_NOT_READY');
    }
    // A voice made by another provider does not exist at this one.
    if (voice.provider !== this.provider.name) {
      throw new SentenceAudioError('VOICE_PROVIDER_CHANGED');
    }
    return voice.providerVoiceId;
  }

  private async generate(
    voiceId: string,
    providerVoiceId: string,
    text: string,
    speed: number,
    cacheKey: string,
  ): Promise<SentenceAudio> {
    let result;
    try {
      // Only the call itself holds one of the places. A sentence that waits
      // to be tried again lets the next one through meanwhile.
      result = await withRetry(
        () =>
          this.limit(() =>
            this.provider.synthesize({ text, providerVoiceId, speed }),
          ),
        {
          retries: SYNTHESIS_RETRIES,
          baseDelayMs: this.retryBaseMs,
          isRetryable: (error) =>
            error instanceof ProviderError && error.retryable,
          delayOf: (error) =>
            error instanceof ProviderError ? error.retryAfterMs : undefined,
        },
      );
    } catch (error) {
      throw new SentenceAudioError(
        error instanceof ProviderError ? error.code : 'INTERNAL_ERROR',
      );
    }

    // The voice may have been deleted while we waited. Its audio must not be kept.
    this.usableVoice(voiceId);
    const extension = EXTENSIONS[result.contentType];
    if (!extension) throw new SentenceAudioError('INTERNAL_ERROR');
    const stored = this.cache.put(
      {
        cacheKey,
        voiceId,
        fileName: `${cacheKey}.${extension}`,
        contentType: result.contentType,
        durationMs: result.durationMs,
      },
      result.audio,
    );
    return { ...this.describe(stored), cached: false };
  }

  private describe(entry: {
    cacheKey: string;
    fileName: string;
    contentType: string;
    durationMs: number;
  }): Omit<SentenceAudio, 'cached'> {
    return {
      cacheKey: entry.cacheKey,
      fileName: entry.fileName,
      contentType: entry.contentType,
      durationMs: entry.durationMs,
    };
  }
}
