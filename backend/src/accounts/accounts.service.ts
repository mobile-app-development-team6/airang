import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomBytes, randomUUID } from 'node:crypto';
import { tokenHash } from '../auth/auth.service.js';
import { MediaService } from '../media/media.service.js';
import { VoicesService } from '../voices/voices.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { DeleteAccountDto } from './accounts.dto.js';
import { within } from '../common/within.js';

/** How long the delete request waits for file and provider cleanup before answering. */
export const ACCOUNT_CLEANUP_WAIT_MS = 10000;
interface Deletion {
  id: string;
  media_ids: string[];
  voice_ids: string[];
  family_ids: string[];
  public_keys: string[];
  state: string;
  receipt_hash: string;
  lease_until: Date | null;
}
const missing = () =>
  new NotFoundException({
    code: 'DELETION_NOT_FOUND',
    message: 'Deletion receipt not found',
  });
@Injectable()
export class AccountsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(MediaService) private readonly media: MediaService,
    @Inject(VoicesService) private readonly voices: VoicesService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}
  async request(
    userId: string,
    credentials: string | DeleteAccountDto,
    sessionId?: string,
  ) {
    await this.auth.reauthenticate(
      userId,
      typeof credentials === 'string' ? { password: credentials } : credentials,
      sessionId,
    );
    const receipt = randomBytes(32).toString('base64url');
    const id = await this.db.transaction(async (m) => {
      const families: { id: string }[] = await m.query(
        'SELECT id FROM families WHERE id IN (SELECT family_id FROM family_members WHERE user_id=$1) ORDER BY id FOR UPDATE',
        [userId],
      );
      const sole: string[] = [];
      for (const f of families) {
        const members: { user_id: string; role: string }[] = await m.query(
          'SELECT user_id,role FROM family_members WHERE family_id=$1',
          [f.id],
        );
        if (members.length === 1) sole.push(f.id);
        else if (
          members.find((member) => member.user_id === userId)?.role ===
            'owner' &&
          !members.some(
            (member) => member.user_id !== userId && member.role === 'owner',
          )
        )
          throw new ConflictException({
            code: 'TRANSFER_FAMILY_OWNERSHIP',
            message:
              'Transfer ownership before deleting an account with other family members',
          });
      }
      const locked = await m.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [userId],
      );
      if (!locked.length) throw new UnauthorizedException();
      const memberships: { family_id: string }[] = await m.query(
        'SELECT family_id FROM family_members WHERE user_id=$1 ORDER BY family_id',
        [userId],
      );
      if (
        JSON.stringify(memberships.map((row) => row.family_id)) !==
        JSON.stringify(families.map((row) => row.id))
      )
        throw new ConflictException({
          code: 'ACCOUNT_CHANGED_RETRY',
          message: 'Family membership changed; retry account deletion',
        });
      const voices: { id: string }[] = await m.query(
        "WITH changed AS (UPDATE voice_profiles SET state=CASE WHEN state='deleted' THEN state ELSE 'deletion_pending' END,revoked_at=coalesce(revoked_at,now()),generation=generation+1 WHERE owner_id=$1 OR family_id=ANY($2::uuid[]) RETURNING id) SELECT * FROM changed",
        [userId, sole],
      );
      const media: { id: string }[] = await m.query(
        "WITH changed AS (UPDATE media SET state=CASE WHEN state='deleted' THEN state ELSE 'deleting' END WHERE uploaded_by=$1 OR family_id=ANY($2::uuid[]) RETURNING id) SELECT * FROM changed",
        [userId, sole],
      );
      const [deletion] = await m.query(
        'INSERT INTO account_deletions(receipt_hash,media_ids,voice_ids,family_ids,public_keys) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [
          tokenHash(receipt),
          media.map((row) => row.id),
          voices.map((row) => row.id),
          sole,
          (
            await m.query(
              'SELECT i.storage_key FROM public_review_images i JOIN public_reviews r ON r.id=i.review_id WHERE (r.author_id=$1 OR r.family_id=ANY($2::uuid[])) AND i.storage_key IS NOT NULL',
              [userId, sole],
            )
          ).map((image: { storage_key: string }) => image.storage_key),
        ],
      );
      await m.query('DELETE FROM auth_sessions WHERE user_id=$1', [userId]);
      await m.query(
        "UPDATE public_reviews SET state='withdrawn',title='',body='',neighborhood='',version=version+1,updated_at=now() WHERE family_id=ANY($1::uuid[]) AND state<>'deleted'",
        [sole],
      );
      await m.query('DELETE FROM activities WHERE author_id=$1', [userId]);
      await m.query('DELETE FROM play_recommendations WHERE requested_by=$1', [
        userId,
      ]);
      await m.query('DELETE FROM family_invites WHERE created_by=$1', [userId]);
      await m.query('DELETE FROM users WHERE id=$1', [userId]);
      return deletion.id as string;
    });
    // The account is gone once the transaction above commits, and the
    // receipt exists only in this answer. Removing files and provider voices
    // can take longer than a client waits, so the answer does not wait for
    // all of it: what is not finished in time carries on here and is retried
    // by the cleanup worker, and the state in the answer says which it was.
    await within(this.process(id), ACCOUNT_CLEANUP_WAIT_MS);
    return { id, receipt, ...(await this.status(id, receipt)) };
  }
  async status(id: string, receipt: string) {
    if (!/^[\w-]{43}$/.test(receipt)) throw missing();
    const [row] = await this.db.query(
      'SELECT state,error_code AS "errorCode",created_at AS "createdAt",completed_at AS "completedAt" FROM account_deletions WHERE id=$1 AND receipt_hash=$2 AND created_at>now()-interval \'30 days\'',
      [id, tokenHash(receipt)],
    );
    if (!row) throw missing();
    return row;
  }
  async process(id: string) {
    const token = randomUUID();
    const row = await this.db.transaction(async (m) => {
      const [r]: Deletion[] = await m.query(
        'SELECT * FROM account_deletions WHERE id=$1 FOR UPDATE',
        [id],
      );
      if (
        !r ||
        r.state === 'completed' ||
        (r.lease_until && new Date(r.lease_until).getTime() > Date.now())
      )
        return null;
      await m.query(
        "UPDATE account_deletions SET state='pending',token=$2,lease_until=now()+interval '10 minutes' WHERE id=$1",
        [id, token],
      );
      return r;
    });
    if (!row) return;
    let failure: string | null = null;
    try {
      await this.media.cleanupAccountFiles(id);
    } catch {
      failure = 'LOCAL_MEDIA_DELETE_FAILED';
    }
    for (const voiceId of row.voice_ids) {
      try {
        await this.voices.processDeletion(voiceId);
      } catch {
        failure ??= 'VOICE_DELETE_PENDING';
      }
    }
    const pending = await this.db.query(
      "SELECT id FROM voice_profiles WHERE id=ANY($1::uuid[]) AND state<>'deleted'",
      [row.voice_ids],
    );
    if (pending.length) failure ??= 'VOICE_DELETE_PENDING';
    try {
      if ((await this.media.cleanupPublicCopies(row.public_keys)).remaining)
        failure ??= 'PUBLIC_MEDIA_DELETE_PENDING';
    } catch {
      failure ??= 'PUBLIC_MEDIA_DELETE_PENDING';
    }
    if (!failure)
      try {
        await this.db.transaction(async (m) => {
          const current = await m.query(
            "SELECT id FROM account_deletions WHERE id=$1 AND token=$2 AND state='pending' FOR UPDATE",
            [id, token],
          );
          if (!current.length) return;
          await m.query(
            'DELETE FROM story_jobs WHERE family_id=ANY($2::uuid[]) OR id IN (SELECT job_id FROM story_job_sentences WHERE voice_profile_id=ANY($1::uuid[]))',
            [row.voice_ids, row.family_ids],
          );
          await m.query('DELETE FROM voice_profiles WHERE id=ANY($1::uuid[])', [
            row.voice_ids,
          ]);
          await m.query(
            'DELETE FROM story_recordings WHERE media_id=ANY($1::uuid[])',
            [row.media_ids],
          );
          await m.query('DELETE FROM media WHERE id=ANY($1::uuid[])', [
            row.media_ids,
          ]);
          await m.query('DELETE FROM families WHERE id=ANY($1::uuid[])', [
            row.family_ids,
          ]);
          await m.query(
            "UPDATE account_deletions SET state='completed',error_code=NULL,completed_at=now(),media_ids='{}',voice_ids='{}',family_ids='{}',public_keys='{}',token=NULL,lease_until=NULL WHERE id=$1",
            [id],
          );
        });
      } catch {
        failure = 'METADATA_DELETE_FAILED';
      }
    if (failure)
      await this.db.query(
        "UPDATE account_deletions SET state='failed',error_code=$3,token=NULL,lease_until=NULL WHERE id=$1 AND token=$2",
        [id, token, failure],
      );
  }
  async processPending() {
    const rows: { id: string }[] = await this.db.query(
      "SELECT id FROM account_deletions WHERE state<>'completed' ORDER BY created_at LIMIT 20",
    );
    for (const row of rows) await this.process(row.id);
    const [count] = await this.db.query(
      "SELECT count(*)::int AS remaining FROM account_deletions WHERE state<>'completed'",
    );
    return { attempted: rows.length, remaining: count.remaining };
  }
}
