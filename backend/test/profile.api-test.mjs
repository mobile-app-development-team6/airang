import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApiContext } from './support/api-context.mjs';
import { seedCatalog, catalogSeed } from '../dist/content/catalog-seed.js';
describe('private profiles, persisted settings and favorites', () => {
  let ctx, first, other;
  const api = (method, path, user = first) =>
    request(ctx.http)
      [method](`/api/v1/users/me${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  beforeAll(async () => {
    ctx = await createApiContext('profile');
    first = await ctx.user('first');
    other = await ctx.user('other');
    await seedCatalog(ctx.source);
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('updates only the authenticated profile and rejects role or userId assignment', async () => {
    await api('patch', '')
      .send({ displayName: 'Changed', userId: other.id })
      .expect(400);
    await api('patch', '')
      .send({ displayName: 'Changed', role: 'admin' })
      .expect(400);
    expect(
      (await api('patch', '').send({ displayName: ' Changed ' }).expect(200))
        .body,
    ).toEqual({ id: first.id, email: first.email, displayName: 'Changed' });
    expect((await api('get', '').expect(200)).body.displayName).toBe('Changed');
    expect((await api('get', '', other).expect(200)).body.displayName).toBe(
      'other',
    );
    await api('patch', '').send({ displayName: '' }).expect(400);
    await request(ctx.http)
      .patch('/api/v1/users/me')
      .send({ displayName: 'Anonymous' })
      .expect(401);
  });
  it('returns explicit defaults and persists partial settings without resetting other fields', async () => {
    expect((await api('get', '/settings').expect(200)).body).toEqual({
      notificationsEnabled: true,
      weeklyReportEnabled: true,
      locale: 'ko',
    });
    await api('patch', '/settings').send({}).expect(400);
    await api('patch', '/settings').send({ locale: null }).expect(400);
    await api('patch', '/settings')
      .send({ notificationsEnabled: 'false' })
      .expect(400);
    expect(
      (
        await api('patch', '/settings')
          .send({ notificationsEnabled: false, locale: 'en' })
          .expect(200)
      ).body,
    ).toEqual({
      notificationsEnabled: false,
      weeklyReportEnabled: true,
      locale: 'en',
    });
    expect(
      (
        await api('patch', '/settings')
          .send({ weeklyReportEnabled: false })
          .expect(200)
      ).body,
    ).toEqual({
      notificationsEnabled: false,
      weeklyReportEnabled: false,
      locale: 'en',
    });
    const [stored] = await ctx.source.query(
      'SELECT * FROM user_settings WHERE user_id=$1',
      [first.id],
    );
    expect(stored.notifications_enabled).toBe(false);
    expect(stored.weekly_report_enabled).toBe(false);
    expect(stored.locale).toBe('en');
    expect((await api('get', '/settings', other).expect(200)).body.locale).toBe(
      'ko',
    );
  });
  it('makes concurrent favorite writes idempotent and isolates users', async () => {
    const id = catalogSeed[0].id;
    const results = await Promise.all([
      api('put', `/favorites/${id}`),
      api('put', `/favorites/${id}`),
    ]);
    expect(results.map((r) => r.status)).toEqual([204, 204]);
    expect(
      await ctx.source.query('SELECT * FROM user_favorites WHERE user_id=$1', [
        first.id,
      ]),
    ).toHaveLength(1);
    expect(
      (await api('get', '/favorites', other).expect(200)).body.items,
    ).toEqual([]);
    await api('delete', `/favorites/${id}`, other).expect(204);
    expect(
      (await api('get', '/favorites').expect(200)).body.items,
    ).toHaveLength(1);
    await api('put', `/favorites/${randomUUID()}`).expect(404);
    await api('put', '/favorites/invalid').expect(400);
  });
  it('paginates and filters favorites while excluding unpublished content', async () => {
    for (const item of catalogSeed.slice(1))
      await api('put', `/favorites/${item.id}`).expect(204);
    const page = (await api('get', '/favorites?limit=2').expect(200)).body;
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    const next = (
      await api('get', `/favorites?limit=2&cursor=${page.nextCursor}`).expect(
        200,
      )
    ).body;
    expect(next.items).toHaveLength(2);
    expect(new Set([...page.items, ...next.items].map((i) => i.id)).size).toBe(
      4,
    );
    expect(
      (await api('get', '/favorites?kind=story').expect(200)).body.items,
    ).toHaveLength(1);
    await api('get', '/favorites?limit=101').expect(400);
    await ctx.source.query(
      'UPDATE catalog_items SET published=false WHERE id=$1',
      [catalogSeed[0].id],
    );
    expect(
      (await api('get', '/favorites').expect(200)).body.items,
    ).toHaveLength(3);
    await api('put', `/favorites/${catalogSeed[0].id}`).expect(404);
    await api('delete', `/favorites/${catalogSeed[1].id}`).expect(204);
    await api('delete', `/favorites/${catalogSeed[1].id}`).expect(204);
    expect(
      (await api('get', '/favorites').expect(200)).body.items,
    ).toHaveLength(2);
  });
});
