import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { FamilyService } from '../family/family.service.js';
import { ContentService } from '../content/content.service.js';
import type { PlaceRecommendationQueryDto } from './outings.dto.js';
@Injectable()
export class OutingsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
    @Inject(ContentService) private readonly content: ContentService,
  ) {}
  async recommend(
    familyId: string,
    userId: string,
    query: PlaceRecommendationQueryDto,
  ) {
    await this.families.requireMember(familyId, userId);
    const [child] = await this.db.query(
      "SELECT (extract(year FROM age((now() AT TIME ZONE 'Asia/Seoul')::date,birth_date))*12+extract(month FROM age((now() AT TIME ZONE 'Asia/Seoul')::date,birth_date)))::int AS age FROM children WHERE id=$1 AND family_id=$2 AND deleted_at IS NULL",
      [query.childId, familyId],
    );
    if (!child)
      throw new NotFoundException({
        code: 'CHILD_NOT_FOUND',
        message: 'Family child not found',
      });
    const result = await this.content.list('place', {
      limit: query.limit,
      cursor: query.cursor,
      neighborhood: query.neighborhood,
      maxDurationMinutes: query.maxDurationMinutes,
      ageMonths: child.age,
    });
    const [catalog] = await this.db.query(
      `SELECT EXISTS(SELECT 1 FROM catalog_items WHERE kind='place' AND published=true) AS available,
      EXISTS(SELECT 1 FROM catalog_items WHERE kind='place' AND published=true AND min_age_months IS NOT NULL
        AND max_age_months IS NOT NULL AND details->'recommendation'->>'automaticEligible' IS DISTINCT FROM 'false') AS eligible`,
    );
    return {
      ...result,
      method: 'catalog-filter-v1',
      liveProviderConnected: false,
      catalogAvailable: catalog.available,
      recommendationReviewRequired: catalog.available && !catalog.eligible,
      emptyReason: result.items.length
        ? null
        : catalog.available
          ? catalog.eligible
            ? 'NO_MATCHING_PLACES'
            : 'PLACE_RECOMMENDATION_REVIEW_REQUIRED'
          : 'PLACE_DATA_NOT_CONFIGURED',
    };
  }
}
