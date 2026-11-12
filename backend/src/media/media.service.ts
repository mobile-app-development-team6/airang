import {
  BadRequestException,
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
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isAbsolute, join, resolve, sep } from 'node:path';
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
  private readonly root: string;
  private readonly backendRoot = fileURLToPath(
    new URL('../../', import.meta.url),
  );
  private readonly dataRoot = resolve(this.backendRoot, '.data');
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    const configured = config.get<string>('MEDIA_ROOT') ?? '.data/media';
    if (isAbsolute(configured))
      throw new Error('MEDIA_ROOT must be relative to backend');
    this.root = resolve(this.backendRoot, configured);
    if (!this.root.startsWith(this.dataRoot + sep))
      throw new Error('MEDIA_ROOT must stay within backend/.data');
  }
  private path(key: string) {
    if (!/^[a-f0-9-]{36}\.(webp|wav)$/.test(key)) throw unavailable();
    return join(this.root, key);
  }
  private async storage() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const physical = await realpath(this.root);
    if (!physical.startsWith(this.dataRoot + sep)) throw unavailable();
  }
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
            const info = await stat(this.path(existing.storage_key));
            if (!info.isFile() || info.size !== existing.bytes)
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
        await this.storage();
        const id = randomUUID(),
          key = id + cleaned.extension;
        written = this.path(key);
        const temporary = written + '.part';
        try {
          await writeFile(temporary, cleaned.buffer, {
            flag: 'wx',
            mode: 0o600,
          });
          await rename(temporary, written);
        } catch (error) {
          await rm(temporary, { force: true });
          throw error;
        }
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
      if (written) await rm(written, { force: true });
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
        buffer: await readFile(this.path(row.storage_key)),
        contentType: row.content_type,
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
      await this.families.requireMember(
        media.family_id,
        userId,
        false,
        manager,
      );
      if (media.uploaded_by !== userId) {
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
      await rm(this.path(row.storage_key), { force: true });
    } catch {
      throw unavailable();
    }
    await this.db.query(
      "UPDATE media SET state='deleted' WHERE id=$1 AND state='deleting'",
      [id],
    );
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
    await this.storage();
    await writeFile(this.path(key), buffer, { flag: 'wx', mode: 0o600 });
    return { key, bytes: buffer.length };
  }
  async readPublicCopy(key: string) {
    return readFile(this.path(key));
  }
  async removePublicCopy(key: string) {
    await rm(this.path(key), { force: true });
  }
  async cleanupAccountFiles(deletionId: string) {
    const rows: { id: string; storage_key: string }[] = await this.db.query(
      "SELECT m.id,m.storage_key FROM media m JOIN account_deletions d ON m.id=ANY(d.media_ids) WHERE d.id=$1 AND d.state<>'completed' AND m.state IN ('deleting','deleted')",
      [deletionId],
    );
    for (const row of rows) {
      await rm(this.path(row.storage_key), { force: true });
      await this.db.query("UPDATE media SET state='deleted' WHERE id=$1", [
        row.id,
      ]);
    }
  }
}
