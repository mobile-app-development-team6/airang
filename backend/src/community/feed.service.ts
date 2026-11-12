import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CommunityService, reviewMissing } from './community.service.js';
import { MediaService } from '../media/media.service.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import type { ReviewFeedDto } from './feed.dto.js';
export const visibleReviewSql =
  "r.state='published' AND r.author_id IS NOT NULL AND EXISTS(SELECT 1 FROM activities a WHERE a.id=r.source_activity_id AND a.deleted_at IS NULL) AND EXISTS(SELECT 1 FROM family_members member WHERE member.family_id=r.family_id AND member.user_id=r.author_id)";
const publicColumns =
  'r.id,r.title,r.body,r.neighborhood,r.age_band AS "ageBand",r.published_at AS "publishedAt",r.updated_at AS "updatedAt",r.version';
interface PublicRow {
  id: string;
  title: string;
  body: string;
  neighborhood: string;
  ageBand: string;
  publishedAt: Date;
  updatedAt: Date;
  version: number;
}
@Injectable()
export class ReviewFeedService {
  constructor(
    @Inject(CommunityService) private readonly community: CommunityService,
    @Inject(MediaService) private readonly media: MediaService,
  ) {}
  private async hydrate(rows: PublicRow[]) {
    if (!rows.length) return [];
    const images: { id: string; review_id: string }[] =
      await this.community.db.query(
        `SELECT i.id,i.review_id FROM public_review_images i JOIN public_reviews r ON r.id=i.review_id JOIN media m ON m.id=i.source_media_id WHERE i.review_id=ANY($1::uuid[]) AND i.state='ready' AND m.state='ready' AND ${visibleReviewSql} ORDER BY i.position`,
        [rows.map((r) => r.id)],
      );
    const counts: { review_id: string; count: number }[] =
      await this.community.db.query(
        'SELECT review_id,count(*)::int AS count FROM review_helpful WHERE review_id=ANY($1::uuid[]) GROUP BY review_id',
        [rows.map((r) => r.id)],
      );
    return rows.map((row) => ({
      ...row,
      authorAlias: '나들이 이웃',
      helpfulCount: counts.find((c) => c.review_id === row.id)?.count ?? 0,
      images: images
        .filter((i) => i.review_id === row.id)
        .map((i) => ({
          id: i.id,
          url: `/api/v1/public/review-images/${i.id}`,
        })),
    }));
  }
  async list(q: ReviewFeedDto) {
    this.community.requireEnabled();
    const values: unknown[] = [];
    const conditions = [visibleReviewSql];
    if (q.neighborhood) {
      values.push(q.neighborhood);
      conditions.push(`r.neighborhood=$${values.length}`);
    }
    if (q.ageBand) {
      values.push(q.ageBand);
      conditions.push(`r.age_band=$${values.length}`);
    }
    if (q.cursor) {
      const cursor = decodeCursor(q.cursor);
      values.push(cursor.time, cursor.id);
      conditions.push(
        `(r.published_at,r.id)<($${values.length - 1}::timestamptz,$${values.length}::uuid)`,
      );
    }
    values.push(q.limit + 1);
    const rows: PublicRow[] = await this.community.db.query(
      `SELECT ${publicColumns} FROM public_reviews r WHERE ${conditions.join(' AND ')} ORDER BY r.published_at DESC,r.id DESC LIMIT $${values.length}`,
      values,
    );
    const page = rows.slice(0, q.limit);
    return {
      items: await this.hydrate(page),
      nextCursor:
        rows.length > q.limit
          ? encodeCursor(page.at(-1)!.publishedAt, page.at(-1)!.id)
          : null,
    };
  }
  async get(id: string) {
    this.community.requireEnabled();
    const rows: PublicRow[] = await this.community.db.query(
      `SELECT ${publicColumns} FROM public_reviews r WHERE r.id=$1 AND ${visibleReviewSql}`,
      [id],
    );
    if (!rows.length) throw reviewMissing();
    return (await this.hydrate(rows))[0];
  }
  async image(id: string) {
    this.community.requireEnabled();
    const [row] = await this.community.db.query(
      `SELECT i.storage_key FROM public_review_images i JOIN public_reviews r ON r.id=i.review_id JOIN media m ON m.id=i.source_media_id WHERE i.id=$1 AND i.state='ready' AND m.state='ready' AND ${visibleReviewSql}`,
      [id],
    );
    if (!row) throw reviewMissing();
    try {
      return await this.media.readPublicCopy(row.storage_key);
    } catch {
      throw new ServiceUnavailableException({
        code: 'PUBLIC_IMAGE_UNAVAILABLE',
        message: 'Public image temporarily unavailable',
      });
    }
  }
}
