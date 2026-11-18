import type { Database } from '../database/database.js';

/**
 * pending  : the provider is still creating the voice
 * ready    : usable
 * failed   : creation failed; the same request may be sent again
 * deleting : deletion was requested, so it must not be used, but the provider has not confirmed yet
 * deleted  : gone at the provider; the row stays so the request key cannot be reused
 */
export type VoiceStatus =
  'pending' | 'ready' | 'failed' | 'deleting' | 'deleted';

export interface VoiceRecord {
  voiceId: string;
  familyId: string;
  requestKey: string;
  /** Hash of what was asked, to tell a retry from a different request with the same key. */
  fingerprint: string;
  status: VoiceStatus;
  /** Name of the provider that created the voice. */
  provider: string;
  providerVoiceId: string | null;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export type VoicePatch = Partial<
  Pick<VoiceRecord, 'status' | 'providerVoiceId' | 'errorCode' | 'fingerprint'>
>;

interface Row {
  voice_id: string;
  family_id: string;
  request_key: string;
  fingerprint: string;
  status: VoiceStatus;
  provider: string;
  provider_voice_id: string | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS: Record<keyof VoicePatch, string> = {
  status: 'status',
  providerVoiceId: 'provider_voice_id',
  errorCode: 'error_code',
  fingerprint: 'fingerprint',
};

const toRecord = (row: Row): VoiceRecord => ({
  voiceId: row.voice_id,
  familyId: row.family_id,
  requestKey: row.request_key,
  fingerprint: row.fingerprint,
  status: row.status,
  provider: row.provider,
  providerVoiceId: row.provider_voice_id,
  errorCode: row.error_code,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class VoiceRepository {
  constructor(private readonly db: Database) {}

  get(voiceId: string): VoiceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM voices WHERE voice_id = ?')
      .get(voiceId) as Row | undefined;
    return row ? toRecord(row) : null;
  }

  findByRequest(familyId: string, requestKey: string): VoiceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM voices WHERE family_id = ? AND request_key = ?')
      .get(familyId, requestKey) as Row | undefined;
    return row ? toRecord(row) : null;
  }

  insert(
    record: Omit<VoiceRecord, 'createdAt' | 'updatedAt' | 'errorCode'>,
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO voices (voice_id, family_id, request_key, fingerprint, status, provider, provider_voice_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.voiceId,
        record.familyId,
        record.requestKey,
        record.fingerprint,
        record.status,
        record.provider,
        record.providerVoiceId,
        now,
        now,
      );
  }

  update(voiceId: string, patch: VoicePatch): void {
    const fields = Object.keys(patch) as Array<keyof VoicePatch>;
    if (!fields.length) return;
    const assignments = fields.map((field) => `${COLUMNS[field]} = ?`);
    this.db
      .prepare(
        `UPDATE voices SET ${assignments.join(', ')}, updated_at = ? WHERE voice_id = ?`,
      )
      .run(
        ...fields.map((field) => patch[field] ?? null),
        new Date().toISOString(),
        voiceId,
      );
  }

  /** Gives a record restored from the provider the request it belongs to. */
  adopt(
    voiceId: string,
    request: Pick<VoiceRecord, 'familyId' | 'requestKey' | 'fingerprint'>,
  ): void {
    this.db
      .prepare(
        `UPDATE voices SET family_id = ?, request_key = ?, fingerprint = ?, updated_at = ? WHERE voice_id = ?`,
      )
      .run(
        request.familyId,
        request.requestKey,
        request.fingerprint,
        new Date().toISOString(),
        voiceId,
      );
  }

  /**
   * A creation that was running when the process stopped can never finish.
   * Marks it failed so the caller can send the request again. Returns how many.
   */
  failInterrupted(): number {
    const result = this.db
      .prepare(
        `UPDATE voices SET status = 'failed', error_code = 'INTERRUPTED', updated_at = ? WHERE status = 'pending'`,
      )
      .run(new Date().toISOString());
    return Number(result.changes);
  }
}
