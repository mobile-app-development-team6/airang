import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { MediaStorage } from './media.storage.js';
import { FamilyService } from '../family/family.service.js';
import { sanitizeMedia } from './media.sanitizer.js';
import type { UploadMediaDto } from './media.dto.js';
import type {} from 'multer';
import sharp from 'sharp';
const missing = () =>
  new NotFoundException({
    code: 'MEDIA_NOT_FOUND',
    message: 'Private media not found',
  });
const unavailable = () =>
  new ServiceUnavailableException({
    code: 'MEDIA_UNAVAILABLE',
    message: 'Media storage unavailable; retry later',
  });
const columns =
  'id,purpose,content_type AS "contentType",bytes,created_at AS "createdAt"';
/** Sorts before every media id. */
const firstId = '00000000-0000-0000-0000-000000000000';
interface MediaRow {
  purpose: string;
  id: string;
  family_id: string;
  uploaded_by: string;
  storage_key: string;
  content_type: string;
  state: string;
}
@Injectable()
export class MediaService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
    @Inject(MediaStorage) private readonly files: MediaStorage,
  ) {}
  async upload(
    familyId: string,
    userId: string,
    input: UploadMediaDto,
    file: Express.Multer.File,
  ) {
    await this.families.requireMember(familyId, userId);
    if (!file?.buffer)
      throw new BadRequestException({
        code: 'INVALID_MEDIA',
        message: 'File is required',
      });
    const cleaned = await sanitizeMedia(
      file.buffer,
      file.mimetype,
      input.purpose,
    );
    const hash = createHash('sha256').update(cleaned.buffer).digest('hex');
    let written: string | undefined;
    try {
      return await this.db.transaction(async (manager) => {
        await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
          familyId,
        ]);
        await this.families.requireMember(familyId, userId, false, manager);
        const [existing] = await manager.query(
          `SELECT ${columns},content_hash,state,storage_key FROM media WHERE family_id=$1 AND uploaded_by=$2 AND creation_key=$3`,
          [familyId, userId, input.idempotencyKey],
        );
        if (existing) {
          if (
            existing.content_hash !== hash ||
            existing.purpose !== input.purpose ||
            existing.state !== 'ready'
          )
            throw new ConflictException({
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Media creation request changed or deleted',
            });
          try {
            if (
              (await this.files.size(existing.storage_key)) !== existing.bytes
            )
              throw unavailable();
          } catch {
            throw unavailable();
          }
          return {
            id: existing.id,
            purpose: existing.purpose,
            contentType: existing.contentType,
            bytes: existing.bytes,
            createdAt: existing.createdAt,
          };
        }
        const [usage] = await manager.query(
          "SELECT coalesce(sum(bytes),0)::bigint AS bytes FROM media WHERE family_id=$1 AND state<>'deleted'",
          [familyId],
        );
        if (Number(usage.bytes) + cleaned.buffer.length > 100 * 1024 * 1024)
          throw new ConflictException({
            code: 'MEDIA_QUOTA',
            message: 'Family media storage quota reached',
          });
        const id = randomUUID(),
          key = id + cleaned.extension;
        written = key;
        await this.files.write(key, cleaned.buffer, cleaned.contentType);
        const [media] = await manager.query(
          `INSERT INTO media(id,family_id,uploaded_by,purpose,content_type,storage_key,bytes,content_hash,creation_key,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'ready') RETURNING ${columns}`,
          [
            id,
            familyId,
            userId,
            input.purpose,
            cleaned.contentType,
            key,
            cleaned.buffer.length,
            hash,
            input.idempotencyKey,
          ],
        );
        return media;
      });
    } catch (error) {
      if (written) await this.files.remove(written);
      throw error;
    }
  }
  private async row(id: string, userId: string): Promise<MediaRow> {
    const [row] = (await this.db.query('SELECT * FROM media WHERE id=$1', [
      id,
    ])) as MediaRow[];
    if (!row || row.state !== 'ready') throw missing();
    if (row.purpose === 'voice' && row.uploaded_by !== userId) throw missing();
    try {
      await this.families.requireMember(row.family_id, userId);
    } catch {
      throw missing();
    }
    return row;
  }
  async metadata(id: string, userId: string) {
    await this.row(id, userId);
    const [media] = await this.db.query(
      `SELECT ${columns} FROM media WHERE id=$1 AND state='ready'`,
      [id],
    );
    if (!media) throw missing();
    return media;
  }
  async content(id: string, userId: string) {
    const row = await this.row(id, userId);
    try {
      return {
        buffer: await this.files.read(row.storage_key),
        contentType: row.content_type,
      };
    } catch {
      throw unavailable();
    }
  }
  /**
   * The file for a reader that may already hold it. A file never changes
   * under its id, so the id is its validator: when the reader's copy carries
   * it, access is checked again and the read from storage is skipped. The
   * raw enrollment sample gets no validator and is never left in a cache.
   */
  async download(id: string, userId: string, held?: string) {
    const row = await this.row(id, userId);
    const validator = row.purpose === 'voice' ? null : `"${row.id}"`;
    const current =
      validator !== null &&
      (held ?? '')
        .split(',')
        .some((tag) => tag.trim().replace(/^W\//, '') === validator);
    if (current)
      return { validator, contentType: row.content_type, buffer: null };
    try {
      return {
        validator,
        contentType: row.content_type,
        buffer: await this.files.read(row.storage_key),
      };
    } catch {
      throw unavailable();
    }
  }
  async remove(id: string, userId: string) {
    const row = await this.db.transaction(async (manager) => {
      const [media] = (await manager.query(
        'SELECT * FROM media WHERE id=$1 FOR UPDATE',
        [id],
      )) as MediaRow[];
      if (!media) throw missing();
      // The uploader may always remove their own file, also after leaving or
      // being removed from the family; reading still requires membership.
      if (media.uploaded_by !== userId) {
        await this.families.requireMember(
          media.family_id,
          userId,
          false,
          manager,
        );
        try {
          await this.families.requireMember(
            media.family_id,
            userId,
            true,
            manager,
          );
        } catch {
          throw new ForbiddenException({
            code: 'MEDIA_OWNER_REQUIRED',
            message: 'Uploader or family owner permission required',
          });
        }
      }
      if (media.state !== 'deleted')
        await manager.query("UPDATE media SET state='deleting' WHERE id=$1", [
          id,
        ]);
      return media;
    });
    if (row.state === 'deleted') return;
    try {
      await this.files.remove(row.storage_key);
    } catch {
      throw unavailable();
    }
    await this.db.query(
      "UPDATE media SET state='deleted' WHERE id=$1 AND state='deleting'",
      [id],
    );
  }
  /**
   * Removes the files of media that a committed transaction already marked
   * `deleting`. A file that cannot be removed stays `deleting` — unreadable,
   * never restored — and is tried again by processPendingDeletions.
   */
  async purge(ids: string[]) {
    const rows: { id: string; storage_key: string }[] = await this.db.query(
      "SELECT id,storage_key FROM media WHERE id=ANY($1::uuid[]) AND state='deleting'",
      [ids],
    );
    let failed = 0;
    for (const row of rows) {
      try {
        await this.files.remove(row.storage_key);
        await this.db.query(
          "UPDATE media SET state='deleted' WHERE id=$1 AND state='deleting'",
          [row.id],
        );
      } catch {
        failed++;
      }
    }
    return failed;
  }
  /** Where the last sweep stopped, so files that keep failing do not hold up the rest. */
  private sweptThrough = firstId;
  /** Retries file removal for media left `deleting` by a failed or deferred deletion. */
  async processPendingDeletions(limit = 20) {
    const size = Math.min(Math.max(limit, 1), 100);
    const next = (after: string): Promise<{ id: string }[]> =>
      this.db.query(
        "SELECT id FROM media WHERE state='deleting' AND id>$1 ORDER BY id LIMIT $2",
        [after, size],
      );
    let rows = await next(this.sweptThrough);
    if (!rows.length) rows = await next(firstId);
    this.sweptThrough = rows.at(-1)?.id ?? firstId;
    await this.purge(rows.map((row) => row.id));
    const [count] = await this.db.query(
      "SELECT count(*)::int AS remaining FROM media WHERE state='deleting'",
    );
    return { attempted: rows.length, remaining: count.remaining as number };
  }
  /** Internal cleanup only: caller must first persist an account deletion task. */
  async cleanupPublicCopies(keys?: string[]) {
    const token = randomUUID();
    const rows: { id: string; storage_key: string }[] = await this.db.query(
      `WITH candidates AS (
      SELECT id FROM public_media_deletions WHERE state='pending' AND (lease_until IS NULL OR lease_until<now()) AND ($1::text[] IS NULL OR storage_key=ANY($1)) ORDER BY created_at,id LIMIT 100 FOR UPDATE SKIP LOCKED
      ),changed AS (UPDATE public_media_deletions d SET token=$2,lease_until=now()+interval '5 minutes',attempts=attempts+1 FROM candidates c WHERE d.id=c.id RETURNING d.id,d.storage_key) SELECT * FROM changed`,
      [keys ?? null, token],
    );
    for (const row of rows) {
      try {
        await this.removePublicCopy(row.storage_key);
        await this.db.transaction(async (m) => {
          await m.query(
            "UPDATE public_review_images SET state='deleted',storage_key=NULL,bytes=NULL WHERE storage_key=$1 AND state='deleting'",
            [row.storage_key],
          );
          await m.query(
            "UPDATE public_media_deletions SET state='deleted',deleted_at=now(),token=NULL,lease_until=NULL,error_code=NULL WHERE id=$1 AND token=$2",
            [row.id, token],
          );
        });
      } catch {
        await this.db.query(
          "UPDATE public_media_deletions SET error_code='FILE_DELETE_FAILED',token=NULL,lease_until=NULL WHERE id=$1 AND token=$2",
          [row.id, token],
        );
      }
    }
    const [count] = await this.db.query(
      "SELECT count(*)::int AS remaining FROM public_media_deletions WHERE state='pending' AND ($1::text[] IS NULL OR storage_key=ANY($1))",
      [keys ?? null],
    );
    return { attempted: rows.length, remaining: count.remaining };
  }
  async createPublicCopy(id: string, userId: string) {
    const row = await this.row(id, userId);
    if (row.purpose !== 'image' || row.uploaded_by !== userId) throw missing();
    const original = await this.content(id, userId);
    const buffer = await sharp(original.buffer)
      .rotate()
      .resize({
        width: 1600,
        height: 1600,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer();
    const key = randomUUID() + '.webp';
    await this.files.write(key, buffer, 'image/webp');
    return { key, bytes: buffer.length };
  }
  async readPublicCopy(key: string) {
    return this.files.read(key);
  }
  async removePublicCopy(key: string) {
    await this.files.remove(key);
  }
  async cleanupAccountFiles(deletionId: string) {
    const rows: { id: string; storage_key: string }[] = await this.db.query(
      "SELECT m.id,m.storage_key FROM media m JOIN account_deletions d ON m.id=ANY(d.media_ids) WHERE d.id=$1 AND d.state<>'completed' AND m.state IN ('deleting','deleted')",
      [deletionId],
    );
    for (const row of rows) {
      await this.files.remove(row.storage_key);
      await this.db.query("UPDATE media SET state='deleted' WHERE id=$1", [
        row.id,
      ]);
    }
  }
}
