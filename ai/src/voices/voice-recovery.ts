import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { withRetry } from '../common/retry.js';
import type { Database } from '../database/database.js';
import { ProviderError } from '../provider/voice-provider.js';
import type { VoiceProvider } from '../provider/voice-provider.js';
import { VoiceRepository } from './voice.repository.js';
import type { VoiceRecord } from './voice.repository.js';

/** The ids this service issues. Nothing else is ever looked up at the provider. */
const VOICE_ID = /^v_[0-9a-f]{32}$/;

/**
 * The name a voice carries at the provider. It holds our id and nothing about
 * the family, and it is the only copy of the link between the two ids that
 * survives when this service loses its database.
 */
export const voiceLabel = (voiceId: string): string => `airang-${voiceId}`;

/**
 * The id of the voice a registration makes. It follows from the request alone,
 * so the same request finds its voice again without any record of it.
 */
export function voiceIdFor(familyId: string, requestKey: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([familyId, requestKey]))
    .digest('hex');
  return `v_${digest.slice(0, 32)}`;
}

/** A record written back from the provider does not know its request yet. */
export const isRestored = (record: VoiceRecord): boolean =>
  record.familyId === '' && record.requestKey === `restored:${record.voiceId}`;

export interface VoiceRecoveryOptions {
  /**
   * False on a host that starts with an empty database every time. A voice
   * that is not on record may then exist all the same, so "no such voice" is
   * only said when a provider that keeps its voices was asked. The mock and
   * the disabled provider keep none: with them the answer is "cannot tell".
   */
  recordsDurable?: boolean;
  /**
   * How often the lookup is tried again after a failure that may pass, and the
   * wait before the first of them. Off unless given: a caller that answers a
   * request of the backend has five seconds in all.
   */
  retries?: number;
  retryBaseMs?: number;
}

/**
 * Finds voices this service has no record of. A host that wipes the disk on
 * every restart leaves the voices at the provider and nothing here, and
 * without this a deletion would be answered "no such voice" while the provider
 * still holds it.
 */
export class VoiceRecovery {
  private readonly voices: VoiceRepository;
  private readonly logger = new Logger('VoiceRecovery');
  /** Lookups running right now, so requests for one voice ask the provider once. */
  private readonly running = new Map<string, Promise<VoiceRecord | null>>();
  private readonly recordsDurable: boolean;
  private readonly retries: number;
  private readonly retryBaseMs: number;

  constructor(
    db: Database,
    private readonly provider: VoiceProvider,
    options: VoiceRecoveryOptions = {},
  ) {
    this.voices = new VoiceRepository(db);
    this.recordsDurable = options.recordsDurable ?? true;
    this.retries = options.retries ?? 0;
    this.retryBaseMs = options.retryBaseMs ?? 0;
  }

  /**
   * The record of a voice, written back from the provider when it is missing.
   * Null means neither side knows the voice. Rejects with the provider's error
   * when the provider could not be asked: the voice may well exist.
   */
  async find(voiceId: string): Promise<VoiceRecord | null> {
    const known = this.voices.get(voiceId);
    if (known || !VOICE_ID.test(voiceId)) return known;
    let task = this.running.get(voiceId);
    if (!task) {
      task = this.restore(voiceId).finally(() => this.running.delete(voiceId));
      this.running.set(voiceId, task);
    }
    return task;
  }

  private async restore(voiceId: string): Promise<VoiceRecord | null> {
    // One answer that went wrong must not fail every sentence that waits on it.
    const found = await withRetry(
      () => this.provider.findVoices(voiceLabel(voiceId)),
      {
        retries: this.retries,
        baseDelayMs: this.retryBaseMs,
        isRetryable: (error) =>
          error instanceof ProviderError && error.retryable,
      },
    );
    // Someone may have written the record while the provider was asked.
    const written = this.voices.get(voiceId);
    if (written) return written;
    if (!found.length) {
      if (!this.provider.keepsVoices && !this.recordsDurable) {
        // Nothing on record, on a host that forgets its records, and nobody
        // to ask. The voice may be held by the provider this service runs
        // with on other days, so it must not be reported as gone.
        throw new ProviderError('UNAVAILABLE', false);
      }
      return null;
    }
    this.voices.insert({
      voiceId,
      familyId: '',
      requestKey: `restored:${voiceId}`,
      fingerprint: '',
      status: 'ready',
      provider: this.provider.name,
      providerVoiceId: found[0],
    });
    this.logger.warn(
      `voice ${voiceId} was not on record and was restored from the provider` +
        (found.length > 1 ? ` (${found.length} voices carry its label)` : ''),
    );
    return this.voices.get(voiceId);
  }
}
