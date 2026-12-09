import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { FamilyService } from '../family/family.service.js';
import { koreanDate, weekRange } from './week.js';
const period =
  "family_id=$1 AND deleted_at IS NULL AND happened_at>=($2::date::timestamp AT TIME ZONE 'Asia/Seoul') AND happened_at<($3::date::timestamp AT TIME ZONE 'Asia/Seoul')";
@Injectable()
export class ReportsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
  ) {}
  private async totals(
    manager: EntityManager,
    familyId: string,
    start: string,
    end: string,
  ) {
    const [row] = await manager.query(
      `SELECT count(*)::int AS count,coalesce(sum(duration_seconds),0)::bigint AS seconds,count(DISTINCT (happened_at AT TIME ZONE 'Asia/Seoul')::date)::int AS days,count(*) FILTER(WHERE kind='play')::int AS play,count(*) FILTER(WHERE kind='outing')::int AS outing,count(*) FILTER(WHERE kind='story')::int AS story,count(*) FILTER(WHERE kind='memory')::int AS memory,count(*) FILTER(WHERE reaction='즐거워요')::int AS happy,count(*) FILTER(WHERE reaction='괜찮아요')::int AS okay,count(*) FILTER(WHERE reaction='아쉬워요')::int AS disappointed FROM activities WHERE ${period}`,
      [familyId, start, end],
    );
    return {
      activityCount: row.count,
      durationSeconds: Number(row.seconds),
      activeDays: row.days,
      byKind: {
        play: row.play,
        outing: row.outing,
        story: row.story,
        memory: row.memory,
      },
      reactions: {
        즐거워요: row.happy,
        괜찮아요: row.okay,
        아쉬워요: row.disappointed,
      },
    };
  }
  private async report(
    manager: EntityManager,
    familyId: string,
    weekOf?: string,
    now = new Date(),
  ) {
    const week = weekRange(weekOf, now),
      totals = await this.totals(manager, familyId, week.start, week.end);
    const daily = await manager.query(
      `SELECT to_char(happened_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS date,count(*)::int AS count,coalesce(sum(duration_seconds),0)::bigint AS seconds FROM activities WHERE ${period} GROUP BY date ORDER BY date`,
      [familyId, week.start, week.end],
    );
    const byChild = await manager.query(
      `SELECT c.id AS "childId",c.nickname AS "childName",count(*)::int AS "activityCount",coalesce(sum(a.duration_seconds),0)::bigint AS seconds FROM activities a JOIN children c ON c.id=ANY(array_prepend(a.child_id,a.additional_child_ids)) WHERE a.family_id=$1 AND a.deleted_at IS NULL AND a.happened_at>=($2::date::timestamp AT TIME ZONE 'Asia/Seoul') AND a.happened_at<($3::date::timestamp AT TIME ZONE 'Asia/Seoul') GROUP BY c.id,c.nickname ORDER BY c.id`,
      [familyId, week.start, week.end],
    );
    return {
      timezone: 'Asia/Seoul',
      method: 'activity-aggregate-v1',
      weekStart: week.start,
      weekEndExclusive: week.end,
      generatedAt: now.toISOString(),
      ...totals,
      daily: week.days.map((date) => {
        const row = daily.find((item: { date: string }) => item.date === date);
        return {
          date,
          activityCount: row?.count ?? 0,
          durationSeconds: Number(row?.seconds ?? 0),
        };
      }),
      byChild: byChild.map(
        (row: {
          childId: string;
          childName: string;
          activityCount: number;
          seconds: string;
        }) => ({
          childId: row.childId,
          childName: row.childName,
          activityCount: row.activityCount,
          durationSeconds: Number(row.seconds),
        }),
      ),
    };
  }
  weekly(familyId: string, userId: string, weekOf?: string) {
    return this.db.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      await this.families.requireMember(familyId, userId, false, manager);
      return this.report(manager, familyId, weekOf);
    });
  }
  dashboard(familyId: string, userId: string) {
    return this.db.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      await this.families.requireMember(familyId, userId, false, manager);
      const now = new Date(),
        today = koreanDate(now);
      const next = new Date(`${today}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      const [family] = await manager.query(
        'SELECT id,name FROM families WHERE id=$1',
        [familyId],
      );
      const [members] = await manager.query(
        'SELECT count(*)::int AS count FROM family_members WHERE family_id=$1',
        [familyId],
      );
      const children = await manager.query(
        'SELECT id,nickname,birth_date::text AS "birthDate" FROM children WHERE family_id=$1 AND deleted_at IS NULL ORDER BY created_at,id',
        [familyId],
      );
      const weekly = await this.report(manager, familyId, undefined, now);
      const todayTotals = await this.totals(
        manager,
        familyId,
        today,
        next.toISOString().slice(0, 10),
      );
      const recentActivities = await manager.query(
        'SELECT id,kind,title,array_to_string(array_prepend(child_name,additional_child_names),\' · \') AS "childName",author_name AS "authorName",duration_seconds AS "durationSeconds",happened_at AS "happenedAt" FROM activities WHERE family_id=$1 AND deleted_at IS NULL ORDER BY happened_at DESC,id DESC LIMIT 3',
        [familyId],
      );
      const [recommendation] = await manager.query(
        'SELECT r.id,r.created_at AS "createdAt" FROM play_recommendations r JOIN children c ON c.id=r.child_id WHERE r.family_id=$1 AND c.deleted_at IS NULL ORDER BY r.created_at DESC,r.id DESC LIMIT 1',
        [familyId],
      );
      return {
        family: { ...family, memberCount: members.count },
        children,
        today: { date: today, ...todayTotals },
        weekly,
        recentActivities,
        latestRecommendation: recommendation ?? null,
      };
    });
  }
}
