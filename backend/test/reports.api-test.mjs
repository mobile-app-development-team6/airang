import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApiContext } from './support/api-context.mjs';
import { koreanDate, weekRange } from '../dist/reports/week.js';
describe('factual dashboard and Korean weekly aggregation', () => {
  let ctx, owner, outsider, family, child, startRecord;
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const report = (user = owner) =>
    auth('get', `/families/${family.id}/weekly-report?weekOf=2026-11-04`, user);
  const record = (durationSeconds, happenedAt) =>
    auth('post', `/families/${family.id}/activities`).send({
      kind: 'memory',
      childId: child.id,
      title: 'Test family time',
      durationSeconds,
      reaction: '즐거워요',
      idempotencyKey: randomUUID(),
      ...(happenedAt ? { happenedAt } : {}),
    });
  beforeAll(async () => {
    ctx = await createApiContext('reports');
    owner = await ctx.user('owner');
    outsider = await ctx.user('outsider');
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    child = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Child',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('uses explicit Korea dates and reports truthful zero/empty states with access checks', async () => {
    expect(koreanDate(new Date('2026-11-08T15:00:00Z'))).toBe('2026-11-09');
    expect(weekRange(undefined, new Date('2026-11-08T15:00:00Z')).start).toBe(
      '2026-11-09',
    );
    const empty = (await report().expect(200)).body;
    expect(empty.weekStart).toBe('2026-11-02');
    expect(empty.activityCount).toBe(0);
    expect(empty.durationSeconds).toBe(0);
    expect(empty.daily).toHaveLength(7);
    expect(empty.byChild).toEqual([]);
    await report(outsider).expect(404);
    await auth(
      'get',
      `/families/${family.id}/weekly-report?weekOf=2026-02-30`,
    ).expect(400);
  });
  it('aggregates exact seconds at Monday inclusive and next-Monday exclusive boundaries', async () => {
    await record(10, '2026-11-01T14:59:59.999Z').expect(201);
    startRecord = (await record(62, '2026-11-01T15:00:00.000Z').expect(201))
      .body;
    await record(125, '2026-11-08T14:59:59.999Z').expect(201);
    await record(999, '2026-11-08T15:00:00.000Z').expect(201);
    const result = (await report().expect(200)).body;
    expect(result.activityCount).toBe(2);
    expect(result.durationSeconds).toBe(187);
    expect(result.activeDays).toBe(2);
    expect(result.daily[0].durationSeconds).toBe(62);
    expect(result.daily[6].durationSeconds).toBe(125);
    expect(result.byKind.memory).toBe(2);
    expect(result.byChild[0].activityCount).toBe(2);
    expect(result.reactions['즐거워요']).toBe(2);
  });
  it('excludes deleted records and derives dashboard facts without changing source data', async () => {
    await auth(
      'delete',
      `/families/${family.id}/activities/${startRecord.id}?version=1`,
    ).expect(204);
    expect((await report().expect(200)).body.durationSeconds).toBe(125);
    await record(30).expect(201);
    const dashboard = (
      await auth('get', `/families/${family.id}/dashboard`).expect(200)
    ).body;
    expect(dashboard.family.id).toBe(family.id);
    expect(dashboard.family.memberCount).toBe(1);
    expect(dashboard.children).toHaveLength(1);
    expect(dashboard.today.activityCount).toBe(1);
    expect(dashboard.today.durationSeconds).toBe(30);
    expect(dashboard.recentActivities).toHaveLength(3);
    expect(dashboard.latestRecommendation).toBeNull();
    expect(dashboard.weekly.method).toBe('activity-aggregate-v1');
    expect(
      (
        await ctx.source.query('SELECT count(*)::int AS count FROM activities')
      )[0].count,
    ).toBe(5);
    await auth('get', `/families/${family.id}/dashboard`, outsider).expect(404);
  });
});
