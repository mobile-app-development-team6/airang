import {
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { FamilyService } from '../family/family.service.js';
export const reviewMissing = () =>
  new NotFoundException({
    code: 'REVIEW_NOT_FOUND',
    message: 'Review not found',
  });
@Injectable()
export class CommunityService {
  readonly enabled: boolean;
  constructor(
    @InjectDataSource() readonly db: DataSource,
    @Inject(FamilyService) readonly families: FamilyService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.enabled = config.get('PUBLIC_SHARING_ENABLED') === 'true';
  }
  requireEnabled() {
    if (!this.enabled)
      throw new ServiceUnavailableException({
        code: 'PUBLIC_SHARING_DISABLED',
        message: 'Public sharing awaits policy approval',
      });
  }
  async policy(f: string, u: string) {
    await this.families.requireMember(f, u);
    return {
      enabled: this.enabled,
      explicitConsentRequired: true,
      imageConsentRequired: true,
      publicFields: [
        'id',
        'title',
        'body',
        'neighborhood',
        'ageBand',
        'authorAlias',
        'publishedAt',
        'updatedAt',
        'version',
        'helpfulCount',
        'images',
      ],
      ageBands: ['0-2', '3-5', '6-8', '9+'],
    };
  }
  async author(m: EntityManager, id: string, u: string, lock = false) {
    const [row] = await m.query(
      `SELECT * FROM public_reviews WHERE id=$1${lock ? ' FOR UPDATE' : ''}`,
      [id],
    );
    if (!row || row.author_id !== u) throw reviewMissing();
    await this.families.requireMember(row.family_id, u, false, m);
    return row;
  }
  async preview(id: string, u: string) {
    const row = await this.author(this.db.manager, id, u);
    const [images] = await this.db.query(
      "SELECT count(*)::int AS n FROM public_review_images WHERE review_id=$1 AND state<>'deleted'",
      [id],
    );
    return {
      id: row.id,
      state: row.state,
      version: row.version,
      enabled: this.enabled,
      selectedImageCount: images.n,
      publicPreview: {
        title: row.title,
        body: row.body,
        neighborhood: row.neighborhood,
        ageBand: row.age_band,
        authorAlias: '나들이 이웃',
      },
    };
  }
}
