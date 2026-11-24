import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { FamilyService } from '../family/family.service.js';
import { placeDistrictSql } from '../content/content.service.js';
import type { PlaceRecommendationQueryDto } from './outings.dto.js';
import type { PlaceQueryDto } from './outings.dto.js';
import { TransitService } from '../transit/transit.service.js';
@Injectable()
export class OutingsService {
  async areas() {
    const rows: {
      district: string | null;
      neighborhood: string | null;
      n: number;
    }[] = await this.db.query(
      `SELECT ${placeDistrictSql} AS district,neighborhood,count(*)::int AS n FROM catalog_items WHERE kind='place' AND published=true GROUP BY district,neighborhood ORDER BY district,neighborhood`,
    );
    const groups = new Map<
      string,
      {
        district: string;
        placeCount: number;
        unassignedNeighborhoodCount: number;
        neighborhoods: { name: string; placeCount: number }[];
      }
    >();
    let unassignedDistrictCount = 0;
    for (const row of rows) {
      if (!row.district) {
        unassignedDistrictCount += row.n;
        continue;
      }
      const group = groups.get(row.district) ?? {
        district: row.district,
        placeCount: 0,
        unassignedNeighborhoodCount: 0,
        neighborhoods: [],
      };
      group.placeCount += row.n;
      if (row.neighborhood)
        group.neighborhoods.push({ name: row.neighborhood, placeCount: row.n });
      else group.unassignedNeighborhoodCount += row.n;
      groups.set(row.district, group);
    }
    return { items: [...groups.values()], unassignedDistrictCount };
  }
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
    @Inject(TransitService) private readonly transit: TransitService,
  ) {}
  list(query: PlaceQueryDto) {
    return this.transit.places(query);
  }
  async recommend(
    familyId: string,
    userId: string,
    query: PlaceRecommendationQueryDto,
  ) {
    await this.families.requireMember(familyId, userId);
    const ids = [query.childId, ...(query.additionalChildIds ?? [])];
    const children: { age: number }[] = await this.db.query(
      "SELECT (extract(year FROM age((now() AT TIME ZONE 'Asia/Seoul')::date,birth_date))*12+extract(month FROM age((now() AT TIME ZONE 'Asia/Seoul')::date,birth_date)))::int AS age FROM children WHERE id=ANY($1::uuid[]) AND family_id=$2 AND deleted_at IS NULL",
      [ids, familyId],
    );
    if (children.length !== ids.length)
      throw new NotFoundException({
        code: 'CHILD_NOT_FOUND',
        message: 'Family child not found',
      });
    const result = await this.transit.places({
      limit: query.limit,
      cursor: query.cursor,
      neighborhood: query.neighborhood,
      district: query.district,
      maxDurationMinutes: query.maxDurationMinutes,
      originStationId: query.originStationId,
      originLatitude: query.originLatitude,
      originLongitude: query.originLongitude,
      travelMode: query.travelMode,
      maxTravelMinutes: query.maxTravelMinutes,
      ageMonths: Math.min(...children.map((c) => c.age)),
      oldestAgeMonths: Math.max(...children.map((c) => c.age)),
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
