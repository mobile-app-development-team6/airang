import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { CatalogQueryDto } from './content.dto.js';
export const catalogColumns =
  'id,kind,title,description,min_age_months AS "minAgeMonths",max_age_months AS "maxAgeMonths",duration_minutes AS "durationMinutes",required_supplies AS "requiredSupplies",neighborhood,details,source,development_only AS "developmentOnly",updated_at AS "updatedAt"';
export const placeDistrictSql =
  "substring(details->>'address' from '([가-힣]+[구군])([[:space:]]|$)')";
@Injectable()
export class ContentService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
  async list(
    kind: string,
    query: CatalogQueryDto & { district?: string; oldestAgeMonths?: number },
  ) {
    const values: unknown[] = [kind];
    const where = ['kind=$1', 'published=true'];
    if (
      kind === 'place' &&
      (query.ageMonths !== undefined || query.maxDurationMinutes !== undefined)
    )
      where.push(
        "details->'recommendation'->>'automaticEligible' IS DISTINCT FROM 'false'",
      );
    const add = (condition: string, value: unknown) => {
      values.push(value);
      where.push(condition.replaceAll('?', `$${values.length}`));
    };
    if (query.cursor) add('id>?::uuid', query.cursor);
    if (query.ageMonths !== undefined)
      add('min_age_months<=? AND max_age_months>=?', query.ageMonths);
    if (query.oldestAgeMonths !== undefined)
      add('max_age_months>=?', query.oldestAgeMonths);
    if (query.maxDurationMinutes !== undefined)
      add('duration_minutes<=?', query.maxDurationMinutes);
    if (query.neighborhood !== undefined)
      add('neighborhood=?', query.neighborhood);
    if (kind === 'place' && query.district !== undefined)
      add(`${placeDistrictSql}=?`, query.district);
    values.push(query.limit + 1);
    const rows = await this.db.query(
      `SELECT ${catalogColumns} FROM catalog_items WHERE ${where.join(' AND ')} ORDER BY id LIMIT $${values.length}`,
      values,
    );
    const hasMore = rows.length > query.limit;
    const items = rows.slice(0, query.limit);
    return { items, nextCursor: hasMore ? items.at(-1).id : null };
  }
  async get(kind: string, id: string) {
    const [item] = await this.db.query(
      `SELECT ${catalogColumns} FROM catalog_items WHERE id=$1 AND kind=$2 AND published=true`,
      [id, kind],
    );
    if (!item)
      throw new NotFoundException({
        code: 'CONTENT_NOT_FOUND',
        message: 'Published content not found',
      });
    return item;
  }
}
