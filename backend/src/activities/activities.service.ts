import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { createHash } from 'node:crypto';
import { FamilyService } from '../family/family.service.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import type {
  ActivityQueryDto,
  CreateActivityDto,
  UpdateActivityDto,
} from './activities.dto.js';
const columns =
  'id,kind,content_id AS "contentId",title,child_id AS "childId",array_to_string(array_prepend(child_name,additional_child_names),\' · \') AS "childName",array_prepend(child_id,additional_child_ids) AS "childIds",author_id AS "authorId",author_name AS "authorName",duration_seconds AS "durationSeconds",reaction,memo,neighborhood,happened_at AS "happenedAt",created_at AS "createdAt",updated_at AS "updatedAt",version';
const missing = () =>
  new NotFoundException({
    code: 'ACTIVITY_NOT_FOUND',
    message: 'Family activity or resource not found',
  });
const invalid = (code: string) =>
  new BadRequestException({ code, message: code });
@Injectable()
export class ActivitiesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
  ) {}
  private async hydrate(manager: EntityManager, rows: Record<string, any>[]) {
    if (!rows.length) return [];
    const photos = await manager.query(
      "SELECT p.activity_id,p.media_id FROM activity_photos p JOIN media m ON m.id=p.media_id WHERE p.activity_id=ANY($1::uuid[]) AND m.state='ready' ORDER BY p.position",
      [rows.map((row) => row.id)],
    );
    return rows.map((row) => ({
      ...row,
      id: row.id as string,
      photoMediaIds: photos
        .filter(
          (photo: { activity_id: string }) => photo.activity_id === row.id,
        )
        .map((photo: { media_id: string }) => photo.media_id),
    }));
  }
  private async read(manager: EntityManager, familyId: string, id: string) {
    const rows = await manager.query(
      `SELECT ${columns} FROM activities WHERE id=$1 AND family_id=$2 AND deleted_at IS NULL`,
      [id, familyId],
    );
    if (!rows.length) throw missing();
    return (await this.hydrate(manager, rows))[0];
  }
  async get(familyId: string, id: string, userId: string) {
    await this.families.requireMember(familyId, userId);
    return this.read(this.db.manager, familyId, id);
  }
  async list(familyId: string, userId: string, query: ActivityQueryDto) {
    await this.families.requireMember(familyId, userId);
    const values: unknown[] = [familyId];
    const where = ['family_id=$1', 'deleted_at IS NULL'];
    if (query.from && query.to && new Date(query.from) >= new Date(query.to))
      throw invalid('INVALID_DATE_RANGE');
    const add = (condition: string, value: unknown) => {
      values.push(value);
      where.push(condition.replace('?', `$${values.length}`));
    };
    if (query.kind) add('kind=?', query.kind);
    if (query.childId)
      add(
        '?::uuid=ANY(array_prepend(child_id,additional_child_ids))',
        query.childId,
      );
    if (query.from) add('happened_at>=?::timestamptz', query.from);
    if (query.to) add('happened_at<?::timestamptz', query.to);
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      values.push(cursor.time, cursor.id);
      where.push(
        `(happened_at,id)<($${values.length - 1}::timestamptz,$${values.length}::uuid)`,
      );
    }
    values.push(query.limit + 1);
    const rows = await this.db.query(
      `SELECT ${columns} FROM activities WHERE ${where.join(' AND ')} ORDER BY happened_at DESC,id DESC LIMIT $${values.length}`,
      values,
    );
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    return {
      items: await this.hydrate(this.db.manager, page),
      nextCursor: hasMore
        ? encodeCursor(page.at(-1).happenedAt, page.at(-1).id)
        : null,
    };
  }
  private async photos(
    manager: EntityManager,
    familyId: string,
    ids: string[],
  ) {
    if (!ids.length) return;
    const rows = await manager.query(
      "SELECT id FROM media WHERE id=ANY($1::uuid[]) AND family_id=$2 AND state='ready' AND purpose='image' FOR SHARE",
      [ids, familyId],
    );
    if (rows.length !== ids.length) throw invalid('INVALID_ACTIVITY_PHOTOS');
  }
  private async replacePhotos(
    manager: EntityManager,
    familyId: string,
    id: string,
    ids: string[],
  ) {
    await manager.query('DELETE FROM activity_photos WHERE activity_id=$1', [
      id,
    ]);
    if (ids.length)
      await manager.query(
        'INSERT INTO activity_photos(activity_id,family_id,media_id,position) SELECT $1,$2,media_id,position FROM jsonb_to_recordset($3::jsonb) AS photo(media_id uuid,position smallint)',
        [
          id,
          familyId,
          JSON.stringify(
            ids.map((media_id, position) => ({ media_id, position })),
          ),
        ],
      );
  }
  async create(familyId: string, userId: string, input: CreateActivityDto) {
    return this.db.transaction((manager) =>
      this.createInTransaction(manager, familyId, userId, input),
    );
  }
  async createInTransaction(
    manager: EntityManager,
    familyId: string,
    userId: string,
    input: CreateActivityDto,
  ) {
    await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
      familyId,
    ]);
    await this.families.requireMember(familyId, userId, false, manager);
    const extra = (input.additionalChildIds ?? [])
      .map((id) => id.toLowerCase())
      .sort();
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          input.kind,
          input.childId,
          input.contentId ?? null,
          input.title ?? null,
          input.durationSeconds,
          input.reaction,
          input.memo,
          input.neighborhood ?? null,
          input.happenedAt ? new Date(input.happenedAt).toISOString() : null,
          input.photoMediaIds,
          ...extra,
        ]),
      )
      .digest('hex');
    const [existing] = await manager.query(
      'SELECT id,creation_hash,deleted_at FROM activities WHERE family_id=$1 AND author_id=$2 AND creation_key=$3',
      [familyId, userId, input.idempotencyKey],
    );
    if (existing) {
      if (existing.creation_hash !== hash)
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Activity creation request changed',
        });
      // The request did succeed once and its record was deleted afterwards.
      // Replaying it must not bring the record back, and it is not a changed
      // request either: the client drops this key and uses a new one.
      if (existing.deleted_at)
        throw new ConflictException({
          code: 'ALREADY_DELETED',
          message:
            'The record created by this request was deleted; use a new idempotencyKey to create another',
        });
      return this.read(manager, familyId, existing.id);
    }
    const [child] = await manager.query(
      "SELECT nickname,target.day>=birth_date AS born,(extract(year FROM age(target.day,birth_date))*12+extract(month FROM age(target.day,birth_date)))::int AS age FROM children CROSS JOIN LATERAL(SELECT (coalesce($3::timestamptz,now()) AT TIME ZONE 'Asia/Seoul')::date AS day) target WHERE id=$1 AND family_id=$2 AND deleted_at IS NULL",
      [input.childId, familyId, input.happenedAt],
    );
    if (!child) throw missing();
    if (!child.born) throw invalid('ACTIVITY_BEFORE_BIRTH');
    const participants: { nickname: string; born: boolean }[] = extra.length
      ? await manager.query(
          "SELECT nickname,birth_date <= (coalesce($3::timestamptz,now()) AT TIME ZONE 'Asia/Seoul')::date AS born FROM children WHERE family_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL ORDER BY id FOR SHARE",
          [familyId, extra, input.happenedAt],
        )
      : [];
    if (
      extra.includes(input.childId.toLowerCase()) ||
      participants.length !== extra.length
    )
      throw missing();
    if (participants.some((c) => !c.born))
      throw invalid('ACTIVITY_BEFORE_BIRTH');
    let title = input.title;
    if (input.contentId) {
      const kind = { play: 'play', story: 'story', outing: 'place' }[
        input.kind
      ];
      if (!kind || input.title !== undefined)
        throw invalid('INVALID_ACTIVITY_CONTENT');
      const [content] = await manager.query(
        'SELECT title FROM catalog_items WHERE id=$1 AND kind=$2 AND published=true FOR SHARE',
        [input.contentId, kind],
      );
      if (!content) throw invalid('INVALID_ACTIVITY_CONTENT');
      title = content.title;
    } else if (['play', 'story'].includes(input.kind) || !title)
      throw invalid('ACTIVITY_CONTENT_REQUIRED');
    if (input.neighborhood !== undefined && input.kind !== 'outing')
      throw invalid('INVALID_ACTIVITY_NEIGHBORHOOD');
    if (
      input.happenedAt &&
      (new Date(input.happenedAt).getTime() > Date.now() + 5 * 60000 ||
        new Date(input.happenedAt).getUTCFullYear() < 1900)
    )
      throw invalid('INVALID_ACTIVITY_TIME');
    await this.photos(manager, familyId, input.photoMediaIds);
    const [author] = await manager.query(
      'SELECT display_name FROM users WHERE id=$1',
      [userId],
    );
    const [activity] = await manager.query(
      `INSERT INTO activities(family_id,child_id,author_id,content_id,kind,title,child_name,author_name,child_age_months,duration_seconds,reaction,memo,neighborhood,happened_at,creation_key,creation_hash,additional_child_ids,additional_child_names)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,coalesce($14::timestamptz,now()),$15,$16,$17,$18) RETURNING id`,
      [
        familyId,
        input.childId,
        userId,
        input.contentId,
        input.kind,
        title,
        child.nickname,
        author.display_name,
        child.age,
        input.durationSeconds,
        input.reaction,
        input.memo,
        input.neighborhood,
        input.happenedAt,
        input.idempotencyKey,
        hash,
        extra,
        participants.map((c) => c.nickname),
      ],
    );
    await this.replacePhotos(
      manager,
      familyId,
      activity.id,
      input.photoMediaIds,
    );
    return this.read(manager, familyId, activity.id);
  }
  private async lock(
    manager: EntityManager,
    familyId: string,
    id: string,
    userId: string,
  ) {
    await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
      familyId,
    ]);
    await this.families.requireMember(familyId, userId, false, manager);
    const [activity] = await manager.query(
      'SELECT author_id,version,deleted_at FROM activities WHERE id=$1 AND family_id=$2 FOR UPDATE',
      [id, familyId],
    );
    if (!activity) throw missing();
    if (activity.author_id !== userId)
      throw new ForbiddenException({
        code: 'AUTHOR_REQUIRED',
        message: 'Only the author may change this activity',
      });
    return activity;
  }
  async update(
    familyId: string,
    id: string,
    userId: string,
    input: UpdateActivityDto,
  ) {
    return this.db.transaction(async (manager) => {
      const activity = await this.lock(manager, familyId, id, userId);
      if (activity.deleted_at) throw missing();
      if (activity.version !== input.version)
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'Activity changed; reload before editing',
        });
      if (
        input.durationSeconds === undefined &&
        input.reaction === undefined &&
        input.memo === undefined &&
        input.photoMediaIds === undefined
      )
        throw invalid('EMPTY_UPDATE');
      if (input.photoMediaIds !== undefined) {
        await this.photos(manager, familyId, input.photoMediaIds);
        await this.replacePhotos(manager, familyId, id, input.photoMediaIds);
      }
      await manager.query(
        'UPDATE activities SET duration_seconds=coalesce($1,duration_seconds),reaction=coalesce($2,reaction),memo=coalesce($3,memo),version=version+1,updated_at=now() WHERE id=$4',
        [input.durationSeconds, input.reaction, input.memo, id],
      );
      return this.read(manager, familyId, id);
    });
  }
  async remove(familyId: string, id: string, userId: string, version: number) {
    if (!Number.isSafeInteger(version) || version < 1 || version > 2147483647)
      throw invalid('INVALID_VERSION');
    await this.db.transaction(async (manager) => {
      const activity = await this.lock(manager, familyId, id, userId);
      if (activity.deleted_at) return;
      if (activity.version !== version)
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'Activity changed; reload before deleting',
        });
      await manager.query(
        'UPDATE activities SET deleted_at=now(),version=version+1,updated_at=now() WHERE id=$1',
        [id],
      );
    });
  }
}
