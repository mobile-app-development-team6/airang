import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Database } from '../database/database.js';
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

  constructor(
    db: Database,
    private readonly provider: VoiceProvider,
  ) {
    this.voices = new VoiceRepository(db);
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
    const found = await this.provider.findVoices(voiceLabel(voiceId));
    // Someone may have written the record while the provider was asked.
    const written = this.voices.get(voiceId);
    if (written || !found.length) return written;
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
