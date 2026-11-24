import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { MyReviewsDto } from './interactions.dto.js';
import { CommunityService, reviewMissing } from './community.service.js';
import {
  SharingService,
  reviewConflict,
  validatePublicText,
} from './sharing.service.js';
import { visibleReviewSql } from './feed.service.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import type {
  ReportReviewDto,
  ModerationDto,
  ReportQueryDto,
  ReportResolutionDto,
} from './moderation.dto.js';
@Injectable()
export class ReviewModerationService {
  async history(id: string, u: string, q: MyReviewsDto) {
    await this.requireAdmin(u);
    const values: unknown[] = [id];
    let cursor = '';
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      values.push(c.time, c.id);
      cursor = 'AND (created_at,id)<($2::timestamptz,$3::uuid)';
    }
    values.push(q.limit + 1);
    const rows = await this.community.db.query(
      `SELECT id,actor_id AS "actorId",action,reason,previous_state AS "previousState",new_state AS "newState",created_at AS "createdAt" FROM review_moderation_audit WHERE review_id=$1 ${cursor} ORDER BY created_at DESC,id DESC LIMIT $${values.length}`,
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
  constructor(
    @Inject(CommunityService) private readonly community: CommunityService,
    @Inject(SharingService) private readonly sharing: SharingService,
  ) {}
  async requireAdmin(u: string, m = this.community.db.manager, lock = false) {
    const rows = await m.query(
      `SELECT user_id FROM community_admins WHERE user_id=$1${lock ? ' FOR SHARE' : ''}`,
      [u],
    );
    if (!rows.length)
      throw new ForbiddenException({
        code: 'COMMUNITY_ADMIN_REQUIRED',
        message: 'Community administrator permission required',
      });
  }
  async report(id: string, u: string, b: ReportReviewDto) {
    this.community.requireEnabled();
    const hash = createHash('sha256')
      .update(JSON.stringify([b.reason, b.details]))
      .digest('hex');
    return this.community.db.transaction(async (m) => {
      const user = await m.query(
        'SELECT id FROM users WHERE id=$1 FOR KEY SHARE',
        [u],
      );
      if (!user.length) throw new UnauthorizedException();
      const [seen] = await m.query(
        'SELECT id,state,request_hash FROM review_reports WHERE review_id=$1 AND reporter_id=$2',
        [id, u],
      );
      if (seen) {
        if (seen.request_hash !== hash)
          throw reviewConflict('REPORT_ALREADY_EXISTS');
        return { id: seen.id, state: seen.state };
      }
      const [review] = await m.query(
        `SELECT r.author_id FROM public_reviews r WHERE r.id=$1 AND ${visibleReviewSql} FOR SHARE OF r`,
        [id],
      );
      if (!review) throw reviewMissing();
      if (review.author_id === u)
        throw new ForbiddenException({
          code: 'OWN_REVIEW_REPORT',
          message: 'Use the author delete action for your own review',
        });
      await m.query(
        'INSERT INTO review_reports(review_id,reporter_id,reason,details,request_hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
        [id, u, b.reason, b.details, hash],
      );
      const [row] = await m.query(
        'SELECT id,state,request_hash FROM review_reports WHERE review_id=$1 AND reporter_id=$2',
        [id, u],
      );
      if (row.request_hash !== hash)
        throw reviewConflict('REPORT_ALREADY_EXISTS');
      return { id: row.id, state: row.state };
    });
  }
  async list(u: string, q: ReportQueryDto) {
    await this.requireAdmin(u);
    const values: unknown[] = [];
    const conditions = ['true'];
    if (q.state) {
      values.push(q.state);
      conditions.push(`report.state=$${values.length}`);
    }
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      values.push(c.time, c.id);
      conditions.push(
        `(report.created_at,report.id)<($${values.length - 1}::timestamptz,$${values.length}::uuid)`,
      );
    }
    values.push(q.limit + 1);
    const rows = await this.community.db.query(
      `SELECT report.id,report.review_id AS "reviewId",report.reason,report.details,report.state,report.version,report.created_at AS "createdAt",report.resolution_note AS "resolutionNote",r.state AS "reviewState",r.title FROM review_reports report JOIN public_reviews r ON r.id=report.review_id WHERE ${conditions.join(' AND ')} ORDER BY report.created_at DESC,report.id DESC LIMIT $${values.length}`,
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
  async moderate(id: string, u: string, b: ModerationDto) {
    const [lookup] = await this.community.db.query(
      'SELECT family_id FROM public_reviews WHERE id=$1',
      [id],
    );
    if (!lookup) throw reviewMissing();
    return this.community.db.transaction(async (m) => {
      await this.requireAdmin(u, m, true);
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        lookup.family_id,
      ]);
      const [row] = await m.query(
        'SELECT * FROM public_reviews WHERE id=$1 FOR UPDATE',
        [id],
      );
      if (!row) throw reviewMissing();
      if (
        row.version !== b.version ||
        (b.action === 'hide'
          ? row.state !== 'published'
          : row.state !== 'hidden')
      )
        throw reviewConflict('MODERATION_VERSION_OR_STATE');
      const state = b.action === 'hide' ? 'hidden' : 'published';
      if (state === 'published') {
        this.community.requireEnabled();
        await this.community.families.requireMember(
          row.family_id,
          row.author_id,
          false,
          m,
        );
        const source = await this.sharing.source(
          m,
          row.family_id,
          row.source_activity_id,
          row.author_id,
        );
        validatePublicText(row.title, row.body, row.neighborhood, [
          source.child_name,
          source.current_child_name,
          ...source.additional_child_names,
          ...source.other_current_names,
          source.display_name,
          source.family_name,
        ]);
      }
      await m.query(
        'UPDATE public_reviews SET state=$2,version=version+1,updated_at=now() WHERE id=$1',
        [id, state],
      );
      await this.audit(m, id, null, u, b.action, b.reason, row.state, state);
      return { id, state, version: row.version + 1 };
    });
  }
  private async audit(
    m: EntityManager,
    id: string,
    report: string | null,
    u: string,
    action: string,
    reason: string,
    previous: string,
    next: string,
  ) {
    await m.query(
      'INSERT INTO review_moderation_audit(review_id,report_id,actor_id,action,reason,previous_state,new_state) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [id, report, u, action, reason, previous, next],
    );
  }
  async resolve(id: string, u: string, b: ReportResolutionDto) {
    return this.community.db.transaction(async (m) => {
      await this.requireAdmin(u, m, true);
      const [row] = await m.query(
        'SELECT * FROM review_reports WHERE id=$1 FOR UPDATE',
        [id],
      );
      if (!row) throw reviewMissing();
      if (row.state === b.state && row.resolution_note === b.note)
        return { id, state: row.state, version: row.version };
      if (row.state !== 'open' || row.version !== b.version)
        throw reviewConflict('REPORT_VERSION_OR_STATE');
      await m.query(
        'UPDATE review_reports SET state=$2,resolution_note=$3,version=version+1,updated_at=now() WHERE id=$1',
        [id, b.state, b.note],
      );
      await this.audit(
        m,
        row.review_id,
        id,
        u,
        b.state === 'resolved' ? 'resolve_report' : 'dismiss_report',
        b.note,
        row.state,
        b.state,
      );
      return { id, state: b.state, version: row.version + 1 };
    });
  }
}
