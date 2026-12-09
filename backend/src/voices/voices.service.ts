import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { AI_ADAPTER, AiError } from '../ai/ai.contract.js';
import type { AiAdapter, VoiceResult } from '../ai/ai.contract.js';
import { FamilyService } from '../family/family.service.js';
import type { RegisterVoiceDto } from './voices.dto.js';
import { MediaService } from '../media/media.service.js';
const missing = () =>
  new NotFoundException({
    code: 'VOICE_NOT_FOUND',
    message: 'Voice profile not found',
  });
const metadata =
  'id,owner_id AS "ownerId",state,error_code AS "errorCode",adapter_mode AS "adapterMode",generation,created_at AS "createdAt",updated_at AS "updatedAt"';
/**
 * Longer than a registration call takes with the default AI timeouts. A call
 * that is still running after this keeps its token, so its late answer is
 * applied over the failure; a retry sends the same upstream request key.
 */
const STALE_REGISTRATION_SECONDS = 120;
@Injectable()
export class VoicesService {
  readonly mode: string;
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
    @Inject(AI_ADAPTER) private readonly ai: AiAdapter,
    @Inject(MediaService) private readonly media: MediaService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.mode = config.get<string>('AI_ADAPTER') ?? 'disabled';
  }
  private async dto(id: string) {
    const [row] = await this.db.query(
      `SELECT ${metadata} FROM voice_profiles WHERE id=$1`,
      [id],
    );
    if (!row) throw missing();
    return { ...row, simulated: row.adapterMode === 'mock' };
  }
  private error(error: unknown) {
    return error instanceof AiError ? error.code : 'UNAVAILABLE';
  }
  private async authorized(id: string, userId: string, owner = false) {
    const [row] = await this.db.query(
      'SELECT * FROM voice_profiles WHERE id=$1',
      [id],
    );
    if (!row) throw missing();
    if (row.owner_id === userId) return row;
    try {
      await this.families.requireMember(row.family_id, userId, owner);
    } catch {
      throw missing();
    }
    return row;
  }
  async list(familyId: string, userId: string) {
    await this.families.requireMember(familyId, userId);
    const rows = await this.db.query(
      `SELECT ${metadata} FROM voice_profiles WHERE family_id=$1 AND state<>'deleted' ORDER BY created_at,id`,
      [familyId],
    );
    return rows.map((row: { adapterMode: string }) => ({
      ...row,
      simulated: row.adapterMode === 'mock',
    }));
  }
  async register(familyId: string, userId: string, input: RegisterVoiceDto) {
    if (this.mode === 'disabled')
      throw new ServiceUnavailableException({
        code: 'AI_DISABLED',
        message: 'AI adapter is not configured',
      });
    let result: { id: string; token?: string };
    try {
      result = await this.db.transaction(async (manager) => {
        await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
          familyId,
        ]);
        await this.families.requireMember(familyId, userId, false, manager);
        const hash = createHash('sha256')
          .update(
            JSON.stringify([
              input.sampleMediaId,
              input.consent,
              input.shareWithFamily,
            ]),
          )
          .digest('hex');
        const [existing] = await manager.query(
          'SELECT id,creation_hash,state,revoked_at FROM voice_profiles WHERE family_id=$1 AND owner_id=$2 AND creation_key=$3',
          [familyId, userId, input.idempotencyKey],
        );
        if (existing) {
          if (existing.creation_hash !== hash)
            throw new ConflictException({
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Voice registration request changed',
            });
          // Registered by this request once, then deleted or revoked. A
          // replay must not register it again under the old key.
          if (existing.revoked_at || existing.state === 'deleted')
            throw new ConflictException({
              code: 'ALREADY_DELETED',
              message:
                'The voice registered by this request was deleted; upload a new sample and use a new idempotencyKey',
            });
          return { id: existing.id };
        }
        const sample = await manager.query(
          "SELECT id FROM media WHERE id=$1 AND family_id=$2 AND uploaded_by=$3 AND purpose='voice' AND state='ready' FOR SHARE",
          [input.sampleMediaId, familyId, userId],
        );
        if (!sample.length)
          throw new ForbiddenException({
            code: 'OWN_VOICE_SAMPLE_REQUIRED',
            message: 'Use your own ready enrollment sample',
          });
        const token = randomUUID();
        const [row] = await manager.query(
          "INSERT INTO voice_profiles(family_id,owner_id,sample_media_id,creation_key,creation_hash,adapter_mode,state,registration_token) VALUES($1,$2,$3,$4,$5,$6,'registering',$7) RETURNING id",
          [
            familyId,
            userId,
            input.sampleMediaId,
            input.idempotencyKey,
            hash,
            this.mode,
            token,
          ],
        );
        return { id: row.id, token };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'VOICE_EXISTS',
          message: 'Remove or retry the existing family voice first',
        });
      throw error;
    }
    if (result.token) await this.submit(result.id, result.token);
    return this.dto(result.id);
  }
  private async submit(id: string, token: string) {
    const [row] = await this.db.query(
      'SELECT * FROM voice_profiles WHERE id=$1 AND registration_token=$2',
      [id, token],
    );
    if (!row || row.revoked_at) return;
    try {
      const sample = await this.media.content(
        row.sample_media_id,
        row.owner_id,
      );
      const [current] = await this.db.query(
        'SELECT revoked_at FROM voice_profiles WHERE id=$1 AND registration_token=$2',
        [id, token],
      );
      if (!current || current.revoked_at) return;
      const result = await this.ai.registerVoice({
        familyId: row.family_id,
        sampleMediaId: row.sample_media_id,
        idempotencyKey: id,
        sampleBase64: sample.buffer.toString('base64'),
        sampleContentType: 'audio/wav',
      });
      await this.apply(id, token, result);
    } catch (error) {
      await this.db.query(
        "UPDATE voice_profiles SET state='failed',error_code=$1,updated_at=now() WHERE id=$2 AND registration_token=$3 AND revoked_at IS NULL",
        [this.error(error), id, token],
      );
    }
  }
  private async apply(id: string, token: string, result: VoiceResult) {
    const rows = await this.db.query(
      `WITH changed AS (UPDATE voice_profiles SET external_id=$1,state=CASE WHEN revoked_at IS NOT NULL THEN 'deletion_pending' ELSE $2 END,error_code=CASE WHEN $2='failed' THEN $3 ELSE NULL END,updated_at=now() WHERE id=$4 AND registration_token=$5 RETURNING revoked_at) SELECT * FROM changed`,
      [result.voiceId, result.status, result.errorCode ?? null, id, token],
    );
    if (rows[0]?.revoked_at) await this.processDeletion(id);
  }
  async get(id: string, userId: string) {
    const row = await this.authorized(id, userId);
    // A registration whose request died with the server never reports back.
    // Without this it stays "registering" for good and cannot be retried.
    if (row.state === 'registering' && !row.revoked_at)
      await this.db.query(
        `UPDATE voice_profiles SET state='failed',error_code='TIMEOUT',updated_at=now() WHERE id=$1 AND state='registering' AND revoked_at IS NULL AND registration_token=$2 AND updated_at<now()-interval '${STALE_REGISTRATION_SECONDS} seconds'`,
        [id, row.registration_token],
      );
    if (['pending', 'ready'].includes(row.state) && !row.revoked_at) {
      if (row.adapter_mode !== this.mode)
        await this.db.query(
          "UPDATE voice_profiles SET state='failed',error_code='ADAPTER_MODE_MISMATCH',updated_at=now() WHERE id=$1 AND revoked_at IS NULL",
          [id],
        );
      else
        try {
          await this.apply(
            id,
            row.registration_token,
            await this.ai.getVoice(row.external_id),
          );
        } catch (error) {
          if (error instanceof AiError && error.code === 'NOT_FOUND')
            await this.db.query(
              "UPDATE voice_profiles SET state='failed',error_code='NOT_FOUND',updated_at=now() WHERE id=$1 AND revoked_at IS NULL",
              [id],
            );
          else
            throw new ServiceUnavailableException({
              code: 'VOICE_LOOKUP_FAILED',
              message: 'Voice status could not be confirmed; retry later',
            });
        }
    }
    return this.dto(id);
  }
  async retry(id: string, userId: string) {
    const row = await this.authorized(id, userId);
    if (row.owner_id !== userId)
      throw new ForbiddenException({
        code: 'VOICE_OWNER_REQUIRED',
        message: 'Only your own voice can be registered',
      });
    const token = randomUUID();
    const claimed = await this.db.query(
      // A sample the AI service judged unusable gives the same answer again.
      "WITH changed AS (UPDATE voice_profiles SET state='registering',registration_token=$1,error_code=NULL,updated_at=now() WHERE id=$2 AND state='failed' AND revoked_at IS NULL AND adapter_mode=$3 AND coalesce(error_code,'') NOT IN ('SAMPLE_TOO_SHORT','SAMPLE_NOT_SPEECH') AND EXISTS(SELECT 1 FROM media WHERE id=voice_profiles.sample_media_id AND state='ready') RETURNING id) SELECT * FROM changed",
      [token, id, this.mode],
    );
    if (!claimed.length)
      throw new ConflictException({
        code: 'VOICE_RETRY_NOT_ALLOWED',
        message: 'Voice is not eligible for retry',
      });
    await this.submit(id, token);
    return this.dto(id);
  }
  async remove(id: string, userId: string) {
    await this.authorized(id, userId, true);
    await this.db.query(
      "UPDATE voice_profiles SET state='deletion_pending',revoked_at=coalesce(revoked_at,now()),generation=generation+CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END,updated_at=now() WHERE id=$1 AND state<>'deleted'",
      [id],
    );
    await this.processDeletion(id);
    // The voice is revoked by now whatever the provider answered, so this is
    // not a failed request. The state says how far the deletion got:
    // deleted, or deletion_pending / deletion_failed, which the cleanup and a
    // repeated delete both carry on from.
    return this.dto(id);
  }
  async processDeletion(id: string): Promise<void> {
    const token = randomUUID();
    const claimed = await this.db.transaction(async (manager) => {
      const [row] = await manager.query(
        'SELECT * FROM voice_profiles WHERE id=$1 FOR UPDATE',
        [id],
      );
      if (!row || !['deletion_pending', 'deletion_failed'].includes(row.state))
        return null;
      if (
        row.deletion_token &&
        new Date(row.deletion_started_at).getTime() > Date.now() - 60000
      )
        return null;
      await manager.query(
        "UPDATE voice_profiles SET state='deletion_pending',deletion_token=$1,deletion_started_at=now() WHERE id=$2",
        [token, id],
      );
      return row;
    });
    if (!claimed) return;
    try {
      if (claimed.adapter_mode === 'http' && this.mode !== 'http')
        throw new AiError('UNAVAILABLE');
      if (claimed.adapter_mode === this.mode) {
        if (claimed.external_id) {
          try {
            await this.ai.deleteVoice(claimed.external_id);
          } catch (error) {
            if (!(error instanceof AiError) || error.code !== 'NOT_FOUND')
              throw error;
          }
        } else
          await this.ai.cancelVoiceRegistration({
            familyId: claimed.family_id,
            sampleMediaId: claimed.sample_media_id,
            idempotencyKey: id,
          });
      }
      // The recording was uploaded to make this voice and nothing else reads
      // it, so it goes with the voice. Marking it in the same transaction
      // hides it at once; the file itself is removed below or by the sweep.
      const sample = await this.db.transaction(async (manager) => {
        const [deleted] = await manager.query(
          "WITH changed AS (UPDATE voice_profiles SET state='deleted',error_code=NULL,deletion_token=NULL,updated_at=now() WHERE id=$1 AND deletion_token=$2 RETURNING sample_media_id) SELECT * FROM changed",
          [id, token],
        );
        if (!deleted) return null;
        const [media] = await manager.query(
          "WITH changed AS (UPDATE media SET state='deleting' WHERE id=$1 AND purpose='voice' AND state='ready' AND NOT EXISTS(SELECT 1 FROM voice_profiles WHERE sample_media_id=$1 AND state<>'deleted') RETURNING id) SELECT * FROM changed",
          [deleted.sample_media_id],
        );
        return (media?.id as string | undefined) ?? null;
      });
      if (sample) await this.media.purge([sample]);
    } catch (error) {
      await this.db.query(
        "UPDATE voice_profiles SET state='deletion_failed',error_code=$1,deletion_token=NULL,updated_at=now() WHERE id=$2 AND deletion_token=$3",
        [this.error(error), id, token],
      );
    }
  }
  async processPendingDeletions(limit = 20) {
    const rows = await this.db.query(
      "SELECT id FROM voice_profiles WHERE state IN ('deletion_pending','deletion_failed') ORDER BY updated_at,id LIMIT $1",
      [Math.min(Math.max(limit, 1), 100)],
    );
    for (const row of rows) await this.processDeletion(row.id);
    const [counts] = await this.db.query(
      "SELECT count(*) FILTER(WHERE id=ANY($1::uuid[]) AND state='deleted')::int AS deleted,count(*) FILTER(WHERE state IN ('deletion_pending','deletion_failed'))::int AS remaining FROM voice_profiles",
      [rows.map((row: { id: string }) => row.id)],
    );
    return {
      attempted: rows.length,
      deleted: counts.deleted,
      remaining: counts.remaining,
    };
  }
}
