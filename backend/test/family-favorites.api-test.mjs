import { beforeAll, afterAll, it, expect } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApiContext } from './support/api-context.mjs';
import { seedCatalog } from '../dist/content/catalog-seed.js';
import { importPlaceResearch } from '../dist/content/place-research.js';
let c, a, b, x, f, place, second;
const call = (m, p, u = a) =>
  request(c.http)
    [m]('/api/v1' + p)
    .set('Authorization', 'Bearer ' + u.token);
beforeAll(async () => {
  c = await createApiContext('familyfav');
  a = await c.user('a');
  b = await c.user('b');
  x = await c.user('x');
  await seedCatalog(c.source);
  await importPlaceResearch(c.source);
  f = (
    await call('post', '/families').send({
      name: '공유 가족',
      idempotencyKey: randomUUID(),
    })
  ).body;
  const inv = (
    await call('post', `/families/${f.id}/invites`).send({
      idempotencyKey: randomUUID(),
    })
  ).body;
  await call('post', '/invites/accept', b)
    .send({ token: inv.token })
    .expect(200);
  [place, second] = (await call('get', '/places?limit=2')).body.items;
});
afterAll(async () => {
  await c?.close();
});
it('shares one idempotent saved place between family members without changing personal favorites', async () => {
  const path = `/families/${f.id}/favorite-places`;
  const rs = await Promise.all([
    call('put', `${path}/${place.id}`),
    call('put', `${path}/${place.id}`, b),
  ]);
  expect(rs.map((r) => r.status)).toEqual([204, 204]);
  expect(
    (await call('get', path, b).expect(200)).body.items.map((p) => p.id),
  ).toEqual([place.id]);
  expect(
    (await call('get', '/users/me/favorites').expect(200)).body.items,
  ).toEqual([]);
  await call('put', `/users/me/favorites/${second.id}`).expect(204);
  expect((await call('get', path, b)).body.items.map((p) => p.id)).toEqual([
    place.id,
  ]);
  await call('delete', `${path}/${place.id}`, b).expect(204);
  await call('delete', `${path}/${place.id}`).expect(204);
  expect((await call('get', path)).body.items).toEqual([]);
});
it('enforces membership, place-only published content, UUID pagination and removal access', async () => {
  const path = `/families/${f.id}/favorite-places`;
  for (const m of ['get', 'put', 'delete'])
    await call(m, m === 'get' ? path : `${path}/${place.id}`, x).expect(404);
  await call('put', `${path}/20000000-0000-4000-8000-000000000001`).expect(404);
  for (const p of [place, second])
    await call('put', `${path}/${p.id}`).expect(204);
  const first = (await call('get', path + '?limit=1')).body;
  expect(first.nextCursor).toBe(first.items[0].id);
  const next = (await call('get', path + '?limit=1&cursor=' + first.nextCursor))
    .body;
  expect(next.items[0].id).not.toBe(first.items[0].id);
  expect(next.nextCursor).toBeNull();
  await c.source.query('UPDATE catalog_items SET published=false WHERE id=$1', [
    place.id,
  ]);
  expect((await call('get', path)).body.items.map((p) => p.id)).toEqual([
    second.id,
  ]);
  await call('delete', `/families/${f.id}/members/${b.id}`).expect(204);
  await call('get', path, b).expect(404);
  await call('get', path + '?limit=0').expect(400);
});
