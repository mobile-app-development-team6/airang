import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { createHash } from 'node:crypto';
import { FamilyService } from '../family/family.service.js';
import { ActivitiesService } from '../activities/activities.service.js';
import type {
  ReadingSessionDto,
  ReadingProgressDto,
  ReadingCompletionDto,
  StoryRecordingDto,
} from './story-playback.dto.js';
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const missing = () =>
  new NotFoundException({
    code: 'STORY_RESOURCE_NOT_FOUND',
    message: 'Story resource not found',
  });
const conflict = (code: string) =>
  new ConflictException({ code, message: code });
const columns =
  'id,child_id AS "childId",story_id AS "storyId",position,elapsed_seconds AS "elapsedSeconds",version,activity_id AS "activityId",completed_at AS "completedAt",updated_at AS "updatedAt"';
@Injectable()
export class StoryPlaybackService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
    @Inject(ActivitiesService) private readonly activities: ActivitiesService,
  ) {}
  private async story(m: EntityManager, id: string) {
    const rows: { sentence_id: string; text: string; position: number }[] =
      await m.query(
        "SELECT s.sentence_id,s.text,s.position FROM story_sentences s JOIN catalog_items c ON c.id=s.story_id AND c.published AND c.kind='story' WHERE s.story_id=$1 ORDER BY position",
        [id],
      );
    if (!rows.length) throw missing();
    return { rows, hash: hash(rows) };
  }
  async start(f: string, s: string, u: string, b: ReadingSessionDto) {
    return this.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [f]);
      await this.families.requireMember(f, u, false, m);
      const [existing] = await m.query(
        'SELECT id,child_id,story_id FROM story_reading_sessions WHERE family_id=$1 AND user_id=$2 AND creation_key=$3',
        [f, u, b.idempotencyKey],
      );
      if (existing) {
        if (existing.child_id !== b.childId || existing.story_id !== s)
          throw conflict('IDEMPOTENCY_CONFLICT');
        return this.read(m, existing.id);
      }
      const child = await m.query(
        'SELECT id FROM children WHERE id=$1 AND family_id=$2 AND deleted_at IS NULL',
        [b.childId, f],
      );
      if (!child.length) throw missing();
      const story = await this.story(m, s);
      const [row] = await m.query(
        'INSERT INTO story_reading_sessions(family_id,child_id,story_id,user_id,creation_key,story_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
        [f, b.childId, s, u, b.idempotencyKey, story.hash],
      );
      return this.read(m, row.id);
    });
  }
  private async read(m: EntityManager, id: string) {
    const [row] = await m.query(
      `SELECT ${columns} FROM story_reading_sessions WHERE id=$1`,
      [id],
    );
    return { ...row, progressSource: 'client-reported' };
  }
  private async authorize(
    m: EntityManager,
    id: string,
    u: string,
    lock = false,
  ) {
    const [lookup] = await m.query(
      'SELECT family_id,user_id FROM story_reading_sessions WHERE id=$1',
      [id],
    );
    if (!lookup || lookup.user_id !== u) throw missing();
    if (lock)
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        lookup.family_id,
      ]);
    await this.families.requireMember(lookup.family_id, u, false, m);
    const [row] = await m.query(
      `SELECT * FROM story_reading_sessions WHERE id=$1${lock ? ' FOR UPDATE' : ''}`,
      [id],
    );
    return row;
  }
  async get(id: string, u: string) {
    await this.authorize(this.db.manager, id, u);
    return this.read(this.db.manager, id);
  }
  async progress(id: string, u: string, b: ReadingProgressDto) {
    return this.db.transaction(async (m) => {
      const row = await this.authorize(m, id, u, true);
      const fingerprint = hash([b.version, b.position, b.elapsedSeconds]);
      const [seen] = await m.query(
        'SELECT request_hash FROM story_progress_requests WHERE session_id=$1 AND request_key=$2',
        [id, b.idempotencyKey],
      );
      if (seen) {
        if (seen.request_hash !== fingerprint)
          throw conflict('IDEMPOTENCY_CONFLICT');
        return this.read(m, id);
      }
      if (row.completed_at) throw conflict('SESSION_COMPLETED');
      const story = await this.story(m, row.story_id);
      if (story.hash !== row.story_hash) throw conflict('STORY_CHANGED');
      if (row.version !== b.version) throw conflict('VERSION_CONFLICT');
      if (
        !story.rows.some((s) => s.position === b.position) ||
        b.elapsedSeconds < row.elapsed_seconds
      )
        throw new BadRequestException({
          code: 'INVALID_READING_PROGRESS',
          message:
            'Position must exist and cumulative elapsed seconds cannot decrease',
        });
      await m.query(
        'UPDATE story_reading_sessions SET position=$2,elapsed_seconds=$3,version=version+1,updated_at=now() WHERE id=$1',
        [id, b.position, b.elapsedSeconds],
      );
      await m.query(
        'INSERT INTO story_progress_requests(session_id,request_key,request_hash) VALUES($1,$2,$3)',
        [id, b.idempotencyKey, fingerprint],
      );
      return this.read(m, id);
    });
  }
  async complete(id: string, u: string, b: ReadingCompletionDto) {
    return this.db.transaction(async (m) => {
      const row = await this.authorize(m, id, u, true);
      const fingerprint = hash([b.reaction, b.memo]);
      if (row.completed_at) {
        if (row.completion_hash !== fingerprint)
          throw conflict('COMPLETION_CONFLICT');
        return this.read(m, id);
      }
      const story = await this.story(m, row.story_id);
      if (story.hash !== row.story_hash) throw conflict('STORY_CHANGED');
      if (
        row.position !== story.rows.at(-1)!.position ||
        row.elapsed_seconds < 1
      )
        throw conflict('READING_NOT_FINISHED');
      const activity = await this.activities.createInTransaction(
        m,
        row.family_id,
        u,
        {
          kind: 'story',
          contentId: row.story_id,
          childId: row.child_id,
          durationSeconds: row.elapsed_seconds,
          reaction: b.reaction,
          memo: b.memo,
          photoMediaIds: [],
          idempotencyKey: id,
        },
      );
      await m.query(
        'UPDATE story_reading_sessions SET activity_id=$2,completion_hash=$3,completed_at=now(),version=version+1,updated_at=now() WHERE id=$1',
        [id, activity.id, fingerprint],
      );
      return this.read(m, id);
    });
  }
  async recording(f: string, s: string, u: string, b: StoryRecordingDto) {
    return this.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [f]);
      await this.families.requireMember(f, u, false, m);
      const [existing] = await m.query(
        'SELECT * FROM story_recordings WHERE family_id=$1 AND user_id=$2 AND creation_key=$3',
        [f, u, b.idempotencyKey],
      );
      if (existing) {
        if (
          existing.story_id !== s ||
          existing.sentence_id !== b.sentenceId ||
          existing.media_id !== b.mediaId ||
          existing.deleted_at
        )
          throw conflict('IDEMPOTENCY_CONFLICT');
        return { id: existing.id };
      }
      const story = await this.story(m, s);
      const sentence = story.rows.find(
        (row) => row.sentence_id === b.sentenceId,
      );
      if (!sentence) throw missing();
      const media = await m.query(
        "SELECT id FROM media WHERE id=$1 AND family_id=$2 AND uploaded_by=$3 AND purpose='recording' AND state='ready' FOR SHARE",
        [b.mediaId, f, u],
      );
      if (!media.length) throw missing();
      // One take per person and sentence. A new take replaces the earlier
      // one instead of standing beside it, where the family would keep
      // hearing the old recording.
      const replaced: { media_id: string }[] = await m.query(
        'WITH changed AS (UPDATE story_recordings SET deleted_at=now() WHERE family_id=$1 AND story_id=$2 AND sentence_id=$3 AND user_id=$4 AND deleted_at IS NULL RETURNING media_id) SELECT * FROM changed',
        [f, s, b.sentenceId, u],
      );
      const [row] = await m.query(
        'INSERT INTO story_recordings(family_id,story_id,sentence_id,text_hash,user_id,media_id,creation_key) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [
          f,
          s,
          b.sentenceId,
          hash(sentence.text),
          u,
          b.mediaId,
          b.idempotencyKey,
        ],
      );
      // The files of the replaced takes are no longer reachable from the app.
      // They are hidden now and removed by the media sweep, unless another
      // recording still uses them.
      if (replaced.length)
        await m.query(
          "UPDATE media SET state='deleting' WHERE id=ANY($1::uuid[]) AND id<>$2 AND uploaded_by=$3 AND purpose='recording' AND state='ready' AND NOT EXISTS(SELECT 1 FROM story_recordings r WHERE r.media_id=media.id AND r.deleted_at IS NULL)",
          [replaced.map((old) => old.media_id), b.mediaId, u],
        );
      return row;
    });
  }
  async recordings(f: string, s: string, u: string) {
    await this.families.requireMember(f, u);
    const story = await this.story(this.db.manager, s);
    const rows = await this.db.query(
      'SELECT r.id,r.sentence_id AS "sentenceId",r.media_id AS "mediaId",r.user_id AS "recordedBy",r.text_hash,r.consented_at AS "consentedAt" FROM story_recordings r JOIN media m ON m.id=r.media_id AND m.state=\'ready\' WHERE r.family_id=$1 AND r.story_id=$2 AND r.deleted_at IS NULL ORDER BY r.consented_at DESC,r.id',
      [f, s],
    );
    return rows
      .filter((r: { sentenceId: string; text_hash: string }) =>
        story.rows.some(
          (sentence) =>
            sentence.sentence_id === r.sentenceId &&
            hash(sentence.text) === r.text_hash,
        ),
      )
      .map(({ text_hash: _hash, ...r }: Record<string, unknown>) => r);
  }
  async removeRecording(id: string, u: string) {
    await this.db.transaction(async (m) => {
      const [row] = await m.query(
        'SELECT * FROM story_recordings WHERE id=$1 FOR UPDATE',
        [id],
      );
      // Only the person who recorded it, and still after leaving the family:
      // nobody else can take their voice out of it for them.
      if (!row || row.user_id !== u) throw missing();
      await m.query(
        'UPDATE story_recordings SET deleted_at=coalesce(deleted_at,now()) WHERE id=$1',
        [id],
      );
    });
  }
}
