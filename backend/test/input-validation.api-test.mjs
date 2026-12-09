import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';

describe('input that used to pass validation and fail as a server error', () => {
  let ctx, user, family, child;
  const api = (method, path) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const activity = (extra) =>
    api('post', `/families/${family.id}/activities`).send({
      childId: child.id,
      kind: 'memory',
      title: '산책',
      durationSeconds: 600,
      reaction: '즐거워요',
      idempotencyKey: randomUUID(),
      ...extra,
    });
  const refused = async (pending) => {
    const response = await pending.expect(400);
    expect(response.body).toMatchObject({
      statusCode: 400,
      code: 'INVALID_REQUEST',
    });
  };
  beforeAll(async () => {
    ctx = await createApiContext('inputs');
    user = await ctx.user('parent');
    family = (
      await api('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    child = (
      await api('post', `/families/${family.id}/children`)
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

  it.each([
    '2026-W47-6',
    '2026-325',
    '2026-11-21',
    '2026-11-21T15:31:12',
    '20261121T153112Z',
    '0000-01-01T00:00:00Z',
    '9999-12-31T23:59:59Z',
  ])('refuses %s as the time of an activity', async (happenedAt) => {
    await refused(activity({ happenedAt }));
    await refused(
      api(
        'get',
        `/families/${family.id}/activities?from=${encodeURIComponent(happenedAt)}`,
      ),
    );
    await refused(
      api(
        'get',
        `/families/${family.id}/activities?to=${encodeURIComponent(happenedAt)}`,
      ),
    );
  });

  it.each([
    // What java.time.Instant.toString() gives the Android app.
    '2026-11-21T06:31:12Z',
    '2026-11-21T06:31:12.123Z',
    '2026-11-21T06:31:12.123456Z',
    '2026-11-21T06:31:12.123456789Z',
    '2026-11-20T15:00:00Z',
    '2026-11-21T15:31:12+09:00',
  ])('still accepts %s', async (happenedAt) => {
    const created = (await activity({ happenedAt }).expect(201)).body;
    expect(Date.parse(created.happenedAt)).toBe(
      Date.parse(happenedAt.replace(/(\.\d{3})\d+/, '$1')),
    );
    await api(
      'get',
      `/families/${family.id}/activities?from=${encodeURIComponent(happenedAt)}`,
    ).expect(200);
  });

  it.each([
    '9999-12-31',
    '0000-01-01',
    '1899-12-31',
    '2026-W47-6',
    '2026-02-30',
  ])('refuses %s as a calendar date', async (date) => {
    await refused(
      api('get', `/families/${family.id}/weekly-report?weekOf=${date}`),
    );
    await refused(
      api('post', `/families/${family.id}/children`).send({
        nickname: 'Other',
        birthDate: date,
        idempotencyKey: randomUUID(),
      }),
    );
  });

  it('still reports a week by any day inside it', async () => {
    const report = (
      await api(
        'get',
        `/families/${family.id}/weekly-report?weekOf=2026-11-21`,
      ).expect(200)
    ).body;
    expect(report.daily).toHaveLength(7);
  });

  it('refuses control characters in text, query and nested values but keeps line breaks', async () => {
    await refused(
      api('post', '/families').send({
        name: 'a\u0000b',
        idempotencyKey: randomUUID(),
      }),
    );
    await refused(activity({ memo: 'bell\u0007' }));
    await refused(activity({ title: 'escape\u001b[0m' }));
    await refused(activity({ title: 'delete\u007f' }));
    await refused(api('get', `/families/${family.id}/activities?kind=play%00`));
    const kept = (
      await activity({ memo: '첫 줄\n둘째 줄\t끝\r\n' }).expect(201)
    ).body;
    expect(kept.memo).toBe('첫 줄\n둘째 줄\t끝\r\n');
    expect(
      await ctx.source.query('SELECT count(*)::int AS n FROM families'),
    ).toEqual([{ n: 1 }]);
  });
});
