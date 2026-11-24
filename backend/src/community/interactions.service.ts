import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { CommunityService, reviewMissing } from './community.service.js';
import {
  SharingService,
  reviewConflict,
  validatePublicText,
} from './sharing.service.js';
import { visibleReviewSql } from './feed.service.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import type { EditReviewDto, MyReviewsDto } from './interactions.dto.js';
import { MediaService } from '../media/media.service.js';
@Injectable()
export class ReviewInteractionsService {
  constructor(
    @Inject(CommunityService) private readonly community: CommunityService,
    @Inject(SharingService) private readonly sharing: SharingService,
    @Inject(MediaService) private readonly media: MediaService,
  ) {}
  async helpfulState(id: string, userId: string) {
    this.community.requireEnabled();
    const [row] = await this.community.db.query(
      `SELECT r.id AS "reviewId",
       EXISTS(SELECT 1 FROM review_helpful h WHERE h.review_id=r.id AND h.user_id=$2) AS helpful,
       (SELECT count(*)::int FROM review_helpful h WHERE h.review_id=r.id) AS "helpfulCount"
       FROM public_reviews r WHERE r.id=$1 AND ${visibleReviewSql}`,
      [id, userId],
    );
    if (!row) throw reviewMissing();
    return row;
  }
  async helpful(id: string, u: string) {
    this.community.requireEnabled();
    await this.community.db.transaction(async (m) => {
      const user = await m.query(
        'SELECT id FROM users WHERE id=$1 FOR KEY SHARE',
        [u],
      );
      if (!user.length) throw new UnauthorizedException();
      const [row] = await m.query(
        `SELECT r.id,r.author_id FROM public_reviews r WHERE r.id=$1 AND ${visibleReviewSql} FOR SHARE OF r`,
        [id],
      );
      if (!row) throw reviewMissing();
      if (row.author_id === u)
        throw new ForbiddenException({
          code: 'OWN_REVIEW_HELPFUL',
          message: 'You cannot mark your own review helpful',
        });
      await m.query(
        'INSERT INTO review_helpful(review_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [id, u],
      );
    });
  }
  async unhelpful(id: string, u: string) {
    await this.community.db.query(
      'DELETE FROM review_helpful WHERE review_id=$1 AND user_id=$2',
      [id, u],
    );
  }
  async edit(id: string, u: string, b: EditReviewDto) {
    const lookup = await this.community.author(
      this.community.db.manager,
      id,
      u,
    );
    await this.community.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        lookup.family_id,
      ]);
      const row = await this.community.author(m, id, u, true);
      if (
        !['draft', 'published'].includes(row.state) ||
        row.version !== b.version
      )
        throw reviewConflict('REVIEW_VERSION_OR_STATE');
      if (row.state === 'published') this.community.requireEnabled();
      const source = await this.sharing.source(
        m,
        row.family_id,
        row.source_activity_id,
        u,
      );
      validatePublicText(b.title, b.body, b.neighborhood, [
        source.child_name,
        source.current_child_name,
        ...source.additional_child_names,
        ...source.other_current_names,
        source.display_name,
        source.family_name,
      ]);
      await m.query(
        "UPDATE public_reviews SET title=$2,body=$3,neighborhood=$4,version=version+1,updated_at=now(),consented_at=CASE WHEN state='published' THEN now() ELSE consented_at END WHERE id=$1",
        [id, b.title.trim(), b.body.trim(), b.neighborhood],
      );
    });
    return this.community.preview(id, u);
  }
  async remove(id: string, u: string, version: number) {
    const lookup = await this.community.author(
      this.community.db.manager,
      id,
      u,
    );
    await this.community.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        lookup.family_id,
      ]);
      const row = await this.community.author(m, id, u, true);
      if (row.state === 'deleted') return;
      if (row.version !== version)
        throw reviewConflict('REVIEW_VERSION_OR_STATE');
      await m.query(
        "UPDATE public_reviews SET state='deleted',title='',body='',neighborhood='',version=version+1,updated_at=now() WHERE id=$1",
        [id],
      );
    });
    await this.cleanupReviewImages(id);
  }
  private async cleanupReviewImages(id: string) {
    const images: { storage_key: string }[] = await this.community.db.query(
      'SELECT storage_key FROM public_review_images WHERE review_id=$1 AND storage_key IS NOT NULL',
      [id],
    );
    // The review is deleted and its images are no longer served whether or
    // not the files could be removed just now, so the request has succeeded.
    // Files that remain stay queued for the cleanup worker and a repeated
    // delete; a storage error here must not turn that into a failure either.
    await this.media
      .cleanupPublicCopies(images.map((image) => image.storage_key))
      .catch(() => undefined);
  }
  async mine(u: string, q: MyReviewsDto) {
    const values: unknown[] = [u];
    let cursor = '';
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      values.push(c.time, c.id);
      cursor = 'AND (r.created_at,r.id)<($2::timestamptz,$3::uuid)';
    }
    values.push(q.limit + 1);
    const rows = await this.community.db.query(
      `SELECT r.id,r.title,r.body,r.state,r.version,r.created_at AS "createdAt",r.updated_at AS "updatedAt" FROM public_reviews r JOIN family_members m ON m.family_id=r.family_id AND m.user_id=$1 WHERE r.author_id=$1 ${cursor} ORDER BY r.created_at DESC,r.id DESC LIMIT $${values.length}`,
      values,
    );
    const page = rows.slice(0, q.limit);
    return {
      items: page,
      nextCursor:
        rows.length > q.limit
          ? encodeCursor(page.at(-1).createdAt, page.at(-1).id)
          : null,
    };
  }
}
