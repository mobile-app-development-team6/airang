import { setTimeout as delay } from 'node:timers/promises';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AudioCache } from '../audio/audio-cache.js';
import { speechProblem } from '../audio/speech-check.js';
import { readWavInfo, WavFormatError } from '../audio/wav.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/database.js';
import { ProviderError, VOICE_PROVIDER } from '../provider/voice-provider.js';
import type { VoiceProvider } from '../provider/voice-provider.js';
import {
  isRestored,
  voiceIdFor,
  voiceLabel,
  VoiceRecovery,
} from './voice-recovery.js';
import { VoiceRepository } from './voice.repository.js';
import type { VoiceRecord } from './voice.repository.js';
import type { RegisterVoiceRequest } from './voice-request.js';

/** What the backend contract knows. "deleting" is internal and reported as failed. */
export interface VoiceView {
  voiceId: string;
  status: 'pending' | 'ready' | 'failed' | 'deleted';
  errorCode?: string;
}

function toView(record: VoiceRecord): VoiceView {
  if (record.status === 'deleting') {
    return {
      voiceId: record.voiceId,
      status: 'failed',
      errorCode: 'DELETION_PENDING',
    };
  }
  return {
    voiceId: record.voiceId,
    status: record.status,
    ...(record.status === 'failed' && record.errorCode
      ? { errorCode: record.errorCode }
      : {}),
  };
}

@Injectable()
export class VoicesService implements OnModuleInit {
  private readonly voices: VoiceRepository;
  private readonly recovery: VoiceRecovery;
  /** Creations running in this process, by voiceId. They never reject. */
  private readonly running = new Map<string, Promise<void>>();
  private readonly minSampleMs: number;
  private readonly maxSampleMs: number;
  private readonly registerWaitMs: number;

  constructor(
    @Inject(DATABASE) db: Database,
    @Inject(VOICE_PROVIDER) private readonly provider: VoiceProvider,
    @Inject(ConfigService) config: ConfigService,
    @Inject(AudioCache) private readonly audio: AudioCache,
  ) {
    this.voices = new VoiceRepository(db);
    this.recovery = new VoiceRecovery(db, provider, {
      recordsDurable: config.getOrThrow<boolean>('VOICE_RECORDS_DURABLE'),
    });
    this.minSampleMs =
      config.getOrThrow<number>('VOICE_SAMPLE_MIN_SECONDS') * 1000;
    this.maxSampleMs =
      config.getOrThrow<number>('VOICE_SAMPLE_MAX_SECONDS') * 1000;
    this.registerWaitMs = config.getOrThrow<number>('VOICE_REGISTER_WAIT_MS');
  }

  onModuleInit(): void {
    this.voices.failInterrupted();
  }

  async register(request: RegisterVoiceRequest): Promise<VoiceView> {
    // No await before the row is written: two identical requests cannot both start a creation.
    const existing =
      this.voices.findByRequest(request.familyId, request.idempotencyKey) ??
      this.claim(request.familyId, request.idempotencyKey, request.fingerprint);
    if (existing) {
      if (existing.status === 'deleting' || existing.status === 'deleted') {
        throw new ConflictException({
          code: 'REGISTRATION_CANCELLED',
          message: 'This request key was cancelled or its voice was deleted',
        });
      }
      if (existing.fingerprint !== request.fingerprint) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'This request key was used with a different request',
        });
      }
      // A repeat of a request that is running or done: answer from what we have.
      if (existing.status !== 'failed') return this.settle(existing.voiceId);
      // A failed one is tried again; the backend's retry reuses its key.
    }

    if (this.provider.name === 'disabled') {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_DISABLED',
        message: 'No voice provider is configured',
      });
    }
    this.assertSample(request.sample);

    const voiceId =
      existing?.voiceId ?? voiceIdFor(request.familyId, request.idempotencyKey);
    if (existing) {
      this.voices.update(voiceId, { status: 'pending', errorCode: null });
    } else {
      this.voices.insert({
        voiceId,
        familyId: request.familyId,
        requestKey: request.idempotencyKey,
        fingerprint: request.fingerprint,
        status: 'pending',
        provider: this.provider.name,
        providerVoiceId: null,
      });
    }
    const task = this.create(voiceId, request.sample).finally(() =>
      this.running.delete(voiceId),
    );
    this.running.set(voiceId, task);
    return this.settle(voiceId);
  }

  async get(voiceId: string): Promise<VoiceView> {
    return toView(await this.locate(voiceId));
  }

  /** Resolves only after the provider confirmed the voice is gone. */
  async delete(voiceId: string): Promise<void> {
    await this.remove(await this.locate(voiceId));
  }

  /** Cancels a registration by its request key, whether or not it ever arrived. */
  async cancel(familyId: string, requestKey: string): Promise<void> {
    const voiceId = voiceIdFor(familyId, requestKey);
    if (!this.voices.findByRequest(familyId, requestKey)) {
      // Without a record the voice may still have been made: ask the provider.
      await this.restore(voiceId);
    }
    // Read again: a registration may have arrived while the provider was asked.
    const record =
      this.voices.findByRequest(familyId, requestKey) ??
      this.claim(familyId, requestKey, '');
    if (record) {
      await this.remove(record);
      return;
    }
    // Nothing arrived yet. Keep the key so a late registration is refused.
    this.voices.insert({
      voiceId,
      familyId,
      requestKey,
      fingerprint: '',
      status: 'deleted',
      provider: this.provider.name,
      providerVoiceId: null,
    });
  }

  private find(voiceId: string): VoiceRecord {
    const record = this.voices.get(voiceId);
    if (!record) {
      throw new NotFoundException({
        code: 'VOICE_NOT_FOUND',
        message: 'Voice not found',
      });
    }
    return record;
  }

  /** Like find, but a voice this service lost track of is looked up at the provider first. */
  private async locate(voiceId: string): Promise<VoiceRecord> {
    await this.restore(voiceId);
    return this.find(voiceId);
  }

  /**
   * "Not found" is only said when the provider was asked and has no such
   * voice. The backend takes it to mean the voice is gone for good: it marks a
   * voice it was reading as failed, and one it was deleting as deleted. So a
   * provider that cannot tell, on a host that forgets its records, also ends
   * here (VoiceRecovery).
   */
  private async restore(voiceId: string): Promise<void> {
    try {
      await this.recovery.find(voiceId);
    } catch {
      throw new ServiceUnavailableException({
        code: 'VOICE_LOOKUP_FAILED',
        message: 'The provider could not be asked about this voice; try again',
      });
    }
  }

  /**
   * A voice restored by its id does not know which request made it. When that
   * request comes back, the record becomes its record again.
   */
  private claim(
    familyId: string,
    requestKey: string,
    fingerprint: string,
  ): VoiceRecord | null {
    const voiceId = voiceIdFor(familyId, requestKey);
    const record = this.voices.get(voiceId);
    if (!record || !isRestored(record)) return null;
    this.voices.adopt(voiceId, { familyId, requestKey, fingerprint });
    return this.voices.get(voiceId);
  }

  private assertSample(sample: Buffer): void {
    let durationMs: number;
    try {
      durationMs = readWavInfo(sample).durationMs;
    } catch (error) {
      if (!(error instanceof WavFormatError)) throw error;
      throw new BadRequestException({
        code: 'INVALID_SAMPLE',
        message: 'Sample must be a PCM WAV file',
      });
    }
    if (durationMs < this.minSampleMs) {
      throw new BadRequestException({
        code: 'SAMPLE_TOO_SHORT',
        message: `Sample must be at least ${this.minSampleMs / 1000} seconds`,
      });
    }
    if (durationMs > this.maxSampleMs) {
      throw new BadRequestException({
        code: 'SAMPLE_TOO_LONG',
        message: `Sample must be at most ${this.maxSampleMs / 1000} seconds`,
      });
    }
    // The mock clones nothing, and its tests and rehearsals send tones.
    const problem = this.provider.simulated ? null : speechProblem(sample);
    if (problem) {
      throw new BadRequestException({
        code: 'SAMPLE_NOT_SPEECH',
        message:
          problem === 'SILENT'
            ? 'Sample holds no audible sound'
            : 'Sample is a steady sound, not speech',
      });
    }
  }

  /** Runs in the background. The sample only lives in memory for this call. */
  private async create(voiceId: string, sample: Buffer): Promise<void> {
    let providerVoiceId: string | null = null;
    let errorCode: string | null = null;
    try {
      // The provider only sees our opaque id, never a family or a name.
      const label = voiceLabel(voiceId);
      // An earlier attempt may have made the voice without this service
      // learning of it: its answer was lost, or the record of it was. Using
      // that voice keeps a second one from being made and left behind.
      [providerVoiceId = null] = await this.provider.findVoices(label);
      providerVoiceId ??= (
        await this.provider.cloneVoice({
          label,
          sample,
          sampleContentType: 'audio/wav',
        })
      ).providerVoiceId;
    } catch (error) {
      errorCode =
        error instanceof ProviderError ? error.code : 'INTERNAL_ERROR';
    }

    if (this.voices.get(voiceId)?.status === 'pending') {
      this.voices.update(
        voiceId,
        providerVoiceId
          ? { status: 'ready', providerVoiceId, errorCode: null }
          : { status: 'failed', errorCode },
      );
    } else if (providerVoiceId) {
      // Deletion was requested meanwhile. Record the voice so remove() can delete it.
      this.voices.update(voiceId, { providerVoiceId });
    }
  }

  /** Gives a running creation a moment to finish, then reports where it stands. */
  private async settle(voiceId: string): Promise<VoiceView> {
    const task = this.running.get(voiceId);
    if (task && this.registerWaitMs > 0) {
      const timer = new AbortController();
      await Promise.race([
        task,
        delay(this.registerWaitMs, undefined, { signal: timer.signal }).catch(
          () => undefined,
        ),
      ]);
      timer.abort();
    }
    return toView(this.find(voiceId));
  }

  private async remove(record: VoiceRecord): Promise<void> {
    const { voiceId } = record;
    if (record.status === 'deleted') return;
    // From here on the voice must not be used, even if the provider call below fails.
    this.voices.update(voiceId, { status: 'deleting' });
    // Audio made with the voice goes first, so its links stop working at once.
    this.audio.purgeVoice(voiceId);
    // Let a running creation finish first, so the voice it makes is known and removed.
    await this.running.get(voiceId);

    const current = this.find(voiceId);
    if (current.status === 'deleted') return;
    try {
      await this.removeAtProvider(current);
    } catch {
      this.voices.update(voiceId, { errorCode: 'DELETION_FAILED' });
      throw new ServiceUnavailableException({
        code: 'VOICE_DELETE_FAILED',
        message: 'The provider did not confirm deletion; try again',
      });
    }
    this.voices.update(voiceId, {
      status: 'deleted',
      providerVoiceId: null,
      errorCode: null,
    });
  }

  /** Resolves once the provider holds nothing of this voice. Rejects when that cannot be said. */
  private async removeAtProvider(record: VoiceRecord): Promise<void> {
    if (record.provider !== this.provider.name) {
      // A mock voice has nothing stored anywhere. Any other voice must be
      // deleted by the provider that made it, or we cannot claim it is gone.
      if (record.provider !== 'mock') throw new ProviderError('UNAVAILABLE');
      return;
    }
    if (record.providerVoiceId) {
      await this.provider.deleteVoice(record.providerVoiceId);
      return;
    }
    // No id on record: the creation failed, or its answer never arrived. In
    // the second case the provider made the voice all the same, and only its
    // label leads back to it.
    for (const id of await this.provider.findVoices(
      voiceLabel(record.voiceId),
    )) {
      await this.provider.deleteVoice(id);
    }
  }
}
