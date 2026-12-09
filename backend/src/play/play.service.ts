import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { createHash } from 'node:crypto';
import { FamilyService } from '../family/family.service.js';
import { catalogColumns } from '../content/content.service.js';
import type { RecommendPlayDto } from './play.dto.js';
const missing = () =>
  new NotFoundException({
    code: 'RECOMMENDATION_NOT_FOUND',
    message: 'Family child or recommendation not found',
  });
interface Candidate {
  id: string;
  details: Record<string, unknown>;
  duration_minutes: number;
  required_supplies: string[];
}
@Injectable()
export class PlayService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
  ) {}
  private async result(manager: EntityManager, id: string, familyId: string) {
    const [recommendation] = await manager.query(
      'SELECT id,conditions,created_at AS "createdAt" FROM play_recommendations WHERE id=$1 AND family_id=$2',
      [id, familyId],
    );
    if (!recommendation) throw missing();
    const items = await manager.query(
      `SELECT ${catalogColumns},i.score,i.reasons FROM play_recommendation_items i JOIN catalog_items c ON c.id=i.content_id WHERE i.recommendation_id=$1 AND c.published=true ORDER BY i.position`,
      [id],
    );
    return { ...recommendation, method: 'rule-based-v1', items };
  }
  async get(familyId: string, id: string, userId: string) {
    await this.families.requireMember(familyId, userId);
    return this.result(this.db.manager, id, familyId);
  }
  async recommend(familyId: string, userId: string, input: RecommendPlayDto) {
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        familyId,
      ]);
      await this.families.requireMember(familyId, userId, false, manager);
      const selected =
        input.materials === undefined
          ? null
          : [
              ...new Set(
                input.materials
                  .map((name) => name.trim().toLowerCase())
                  .filter(Boolean),
              ),
            ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const extra = [...(input.additionalChildIds ?? [])].sort();
      const hash = createHash('sha256')
        .update(
          JSON.stringify([
            input.childId,
            input.minutes,
            input.mood,
            input.space,
            input.variation,
            selected,
            ...extra,
          ]),
        )
        .digest('hex');
      const [existing] = await manager.query(
        'SELECT id,request_hash FROM play_recommendations WHERE family_id=$1 AND requested_by=$2 AND creation_key=$3',
        [familyId, userId, input.idempotencyKey],
      );
      if (existing) {
        if (existing.request_hash !== hash)
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Recommendation request changed',
          });
        return this.result(manager, existing.id, familyId);
      }
      const children: { age: number }[] = await manager.query(
        "SELECT (extract(year FROM age((now() AT TIME ZONE 'Asia/Seoul')::date,birth_date))*12+extract(month FROM age((now() AT TIME ZONE 'Asia/Seoul')::date,birth_date)))::int AS age FROM children WHERE id=ANY($1::uuid[]) AND family_id=$2 AND deleted_at IS NULL",
        [[input.childId, ...extra], familyId],
      );
      if (children.length !== extra.length + 1) throw missing();
      const ages = children.map((c) => c.age);
      const supplies =
        selected ??
        (
          await manager.query(
            'SELECT name_key FROM supplies WHERE family_id=$1 AND available=true AND deleted_at IS NULL',
            [familyId],
          )
        ).map((row: { name_key: string }) => row.name_key);
      const candidates = (await manager.query(
        `SELECT c.id,c.details,c.duration_minutes,c.required_supplies FROM catalog_items c WHERE c.kind='play' AND c.published=true AND c.min_age_months<=$1 AND c.max_age_months>=$5 AND c.duration_minutes<=$2 AND coalesce(c.details->>'space','실내')=$3 AND NOT EXISTS(SELECT 1 FROM unnest(c.required_supplies) material WHERE lower(trim(material))<>ALL($4::text[])) ORDER BY c.id LIMIT 500`,
        [
          Math.min(...ages),
          input.minutes,
          input.space,
          supplies,
          Math.max(...ages),
        ],
      )) as Candidate[];
      const history = await manager.query(
        "SELECT i.content_id,count(*)::int AS count FROM play_recommendation_items i JOIN play_recommendations r ON r.id=i.recommendation_id WHERE r.family_id=$1 AND r.child_id=$2 AND r.created_at>=now()-interval '7 days' GROUP BY i.content_id",
        [familyId, input.childId],
      );
      const counts = new Map<string, number>(
        history.map((row: { content_id: string; count: number }) => [
          row.content_id,
          row.count,
        ]),
      );
      const activityHistory = await manager.query(
        "SELECT content_id,count(*)::int AS count,count(*) FILTER(WHERE reaction='아쉬워요')::int AS disappointed FROM activities WHERE family_id=$1 AND array_prepend(child_id,additional_child_ids) && $2::uuid[] AND kind='play' AND deleted_at IS NULL AND happened_at>=now()-interval '7 days' GROUP BY content_id",
        [familyId, [input.childId, ...extra]],
      );
      const activityScores = new Map<string, number>(
        activityHistory.map(
          (row: {
            content_id: string;
            count: number;
            disappointed: number;
          }) => [row.content_id, row.count * 10 + row.disappointed * 5],
        ),
      );
      const ranked = candidates
        .map((item, index) => ({
          item,
          score:
            (counts.get(item.id) ?? 0) * 10 +
            (activityScores.get(item.id) ?? 0) +
            (input.mood === '보통' || item.details.mood === input.mood ? 0 : 3),
          tie: (index + input.variation) % Math.max(candidates.length, 1),
        }))
        .sort(
          (a, b) =>
            a.score - b.score ||
            a.tie - b.tie ||
            a.item.id.localeCompare(b.item.id),
        );
      const categories = new Set<unknown>();
      const chosen = ranked
        .filter(({ item }) => {
          const category = item.details.category ?? item.id;
          if (categories.has(category)) return false;
          categories.add(category);
          return true;
        })
        .slice(0, 3);
      const conditions = {
        childId: input.childId,
        ageMonths: Math.min(...ages),
        ...(extra.length ? { additionalChildIds: extra } : {}),
        minutes: input.minutes,
        mood: input.mood,
        space: input.space,
        materials: supplies,
        variation: input.variation,
      };
      const [recommendation] = await manager.query(
        'INSERT INTO play_recommendations(family_id,child_id,requested_by,creation_key,request_hash,conditions) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
        [
          familyId,
          input.childId,
          userId,
          input.idempotencyKey,
          hash,
          JSON.stringify(conditions),
        ],
      );
      if (chosen.length) {
        const items = chosen.map(({ item, score }, position) => ({
          content_id: item.id,
          position,
          score,
          reasons: [
            'AGE_MATCH',
            'TIME_MATCH',
            'MATERIALS_AVAILABLE',
            ...(item.details.mood === input.mood ? ['MOOD_MATCH'] : []),
          ],
        }));
        await manager.query(
          'INSERT INTO play_recommendation_items(recommendation_id,content_id,position,score,reasons) SELECT $1,content_id,position,score,reasons FROM jsonb_to_recordset($2::jsonb) AS item(content_id uuid,position smallint,score integer,reasons jsonb)',
          [recommendation.id, JSON.stringify(items)],
        );
      }
      return this.result(manager, recommendation.id, familyId);
    });
  }
}
