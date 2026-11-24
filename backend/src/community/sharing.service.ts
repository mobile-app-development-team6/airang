import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CommunityService, reviewMissing } from './community.service.js';
import { MediaService } from '../media/media.service.js';
import type { EntityManager } from 'typeorm';
import type { ReviewDraftDto, PublishReviewDto } from './sharing.dto.js';
export const reviewConflict = (code: string) =>
  new ConflictException({ code, message: code });
export function validatePublicText(
  title: string,
  body: string,
  neighborhood: string,
  privateNames: string[] = [],
) {
  const text = `${title}\n${body}`.normalize('NFC');
  if (
    !title.trim() ||
    !body.trim() ||
    !/^[가-힣]{1,12}(구|동|읍|면|군)$/.test(neighborhood) ||
    /<[^>]*>|https?:|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+82[ -]?)?0?1[016789][ -]?\d{3,4}[ -]?\d{4}|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}\s*(살|개월|세)|\d{8,}|\d{2,3}\.\d{4,}/iu.test(
      text,
    ) ||
    privateNames.some(
      (name) =>
        name.trim().length >= 2 &&
        text.toLowerCase().includes(name.normalize('NFC').trim().toLowerCase()),
    )
  )
    throw new BadRequestException({
      code: 'PUBLIC_TEXT_PRIVACY',
      message:
        'Remove personal names, contact details, exact age/location and links; use a coarse neighborhood',
    });
}
@Injectable()
export class SharingService {
  constructor(
    @Inject(CommunityService) private readonly community: CommunityService,
    @Inject(MediaService) private readonly media: MediaService,
  ) {}
  async source(m: EntityManager, f: string, id: string, u: string) {
    const [row] = await m.query(
      "SELECT a.*, ARRAY(SELECT nickname FROM children WHERE id=ANY(a.additional_child_ids)) AS other_current_names,c.nickname AS current_child_name,u.display_name,f.name AS family_name FROM activities a JOIN children c ON c.id=a.child_id JOIN users u ON u.id=a.author_id JOIN families f ON f.id=a.family_id WHERE a.id=$1 AND a.family_id=$2 AND a.author_id=$3 AND a.kind='outing' AND a.deleted_at IS NULL",
      [id, f, u],
    );
    if (!row) throw reviewMissing();
    return row;
  }
  async draft(f: string, u: string, b: ReviewDraftDto) {
    try {
      return await this.community.db.transaction(async (m) => {
        await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [f]);
        await this.community.families.requireMember(f, u, false, m);
        const fingerprint = createHash('sha256')
          .update(
            JSON.stringify([
              b.activityId,
              b.title,
              b.body,
              b.neighborhood,
              b.photoMediaIds,
            ]),
          )
          .digest('hex');
        const [existing] = await m.query(
          'SELECT id,creation_hash FROM public_reviews WHERE family_id=$1 AND author_id=$2 AND creation_key=$3',
          [f, u, b.idempotencyKey],
        );
        if (existing) {
          if (existing.creation_hash !== fingerprint)
            throw reviewConflict('IDEMPOTENCY_CONFLICT');
          return { id: existing.id as string };
        }
        const [quota] = await m.query(
          "SELECT count(*)::int AS n FROM public_reviews WHERE family_id=$1 AND state IN ('draft','published','hidden')",
          [f],
        );
        if (quota.n >= 100) throw reviewConflict('PUBLIC_REVIEW_QUOTA');
        const source = await this.source(m, f, b.activityId, u);
        validatePublicText(b.title, b.body, b.neighborhood, [
          source.child_name,
          source.current_child_name,
          ...source.additional_child_names,
          ...source.other_current_names,
          source.display_name,
          source.family_name,
        ]);
        if (b.photoMediaIds.length) {
          const found = await m.query(
            "SELECT m.id FROM media m JOIN activity_photos p ON p.media_id=m.id AND p.activity_id=$1 WHERE m.id=ANY($2::uuid[]) AND m.family_id=$3 AND m.uploaded_by=$4 AND m.purpose='image' AND m.state='ready' FOR SHARE OF m",
            [b.activityId, b.photoMediaIds, f, u],
          );
          if (found.length !== b.photoMediaIds.length) throw reviewMissing();
        }
        const age = source.child_age_months;
        const band =
          age < 36 ? '0-2' : age < 72 ? '3-5' : age < 108 ? '6-8' : '9+';
        const [row] = await m.query(
          'INSERT INTO public_reviews(family_id,source_activity_id,author_id,creation_key,creation_hash,title,body,neighborhood,age_band) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
          [
            f,
            b.activityId,
            u,
            b.idempotencyKey,
            fingerprint,
            b.title,
            b.body,
            b.neighborhood,
            band,
          ],
        );
        for (const [position, id] of b.photoMediaIds.entries())
          await m.query(
            'INSERT INTO public_review_images(review_id,family_id,source_media_id,position) VALUES($1,$2,$3,$4)',
            [row.id, f, id, position],
          );
        return { id: row.id as string };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw reviewConflict('REVIEW_ALREADY_EXISTS');
      throw error;
    }
  }
  async byActivity(f: string, u: string, activityId: string) {
    return this.community.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR SHARE', [f]);
      await this.community.families.requireMember(f, u, false, m);
      await this.source(m, f, activityId, u);
      const [review] = await m.query(
        `SELECT r.id,r.state,r.version,r.title,r.body,r.neighborhood,
         ARRAY(SELECT i.source_media_id FROM public_review_images i
           JOIN media p ON p.id=i.source_media_id AND p.family_id=r.family_id
           WHERE i.review_id=r.id AND i.state IN ('pending','ready')
             AND p.state='ready' AND p.uploaded_by=$3
           ORDER BY i.position) AS "photoMediaIds"
         FROM public_reviews r
         WHERE r.family_id=$1 AND r.source_activity_id=$2 AND r.author_id=$3
           AND r.state IN ('draft','published','hidden')`,
        [f, activityId, u],
      );
      return { review: review ?? null };
    });
  }
  async publish(id: string, u: string, b: PublishReviewDto) {
    this.community.requireEnabled();
    const lookup = await this.community.author(
      this.community.db.manager,
      id,
      u,
    );
    const written: string[] = [];
    try {
      await this.community.db.transaction(async (m) => {
        await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
          lookup.family_id,
        ]);
        const row = await this.community.author(m, id, u, true);
        if (row.state === 'published') return;
        if (row.state !== 'draft' || row.version !== b.version)
          throw reviewConflict('REVIEW_VERSION_OR_STATE');
        const source = await this.source(
          m,
          row.family_id,
          row.source_activity_id,
          u,
        );
        validatePublicText(row.title, row.body, row.neighborhood, [
          source.child_name,
          source.current_child_name,
          ...source.additional_child_names,
          ...source.other_current_names,
          source.display_name,
          source.family_name,
        ]);
        const images: { id: string; source_media_id: string }[] = await m.query(
          'SELECT id,source_media_id FROM public_review_images WHERE review_id=$1 ORDER BY position',
          [id],
        );
        if (images.length && !b.imageConsent)
          throw new BadRequestException({
            code: 'IMAGE_CONSENT_REQUIRED',
            message:
              'Confirm you have permission to publish every identifiable person in the selected images',
          });
        for (const image of images) {
          const current = await m.query(
            "SELECT id FROM media WHERE id=$1 AND uploaded_by=$2 AND state='ready' FOR SHARE",
            [image.source_media_id, u],
          );
          if (!current.length) throw reviewMissing();
          const copy = await this.media.createPublicCopy(
            image.source_media_id,
            u,
          );
          written.push(copy.key);
          const [usage] = await m.query(
            "SELECT coalesce(sum(bytes),0)::bigint AS bytes,count(*)::int AS n FROM public_review_images WHERE family_id=$1 AND storage_key IS NOT NULL AND state<>'deleted'",
            [row.family_id],
          );
          if (
            Number(usage.bytes) + copy.bytes > 100 * 1024 * 1024 ||
            usage.n >= 500
          )
            throw reviewConflict('PUBLIC_MEDIA_QUOTA');
          await m.query(
            "UPDATE public_review_images SET state='ready',storage_key=$2,bytes=$3 WHERE id=$1",
            [image.id, copy.key, copy.bytes],
          );
        }
        await m.query(
          "UPDATE public_reviews SET state='published',consented_at=now(),image_consented_at=CASE WHEN $2 THEN now() END,published_at=now(),version=version+1,updated_at=now() WHERE id=$1",
          [id, b.imageConsent],
        );
      });
    } catch (error) {
      await Promise.allSettled(
        written.map((key) => this.media.removePublicCopy(key)),
      );
      throw error;
    }
    return this.community.preview(id, u);
  }
}
