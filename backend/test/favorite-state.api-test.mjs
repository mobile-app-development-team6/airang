import { beforeAll, afterAll, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';

let c, owner, member, outsider, family, id;
const call = (method, path, user = owner) =>
  request(c.http)
    [method]('/api/v1' + path)
    .set('Authorization', 'Bearer ' + user.token);
const personal = () => `/users/me/favorites/${id}`;
const shared = () => `/families/${family.id}/favorite-places/${id}`;
beforeAll(async () => {
  c = await createApiContext('favoritestate');
  owner = await c.user('owner');
  member = await c.user('member');
  outsider = await c.user('outsider');
  family = (
    await call('post', '/families')
      .send({ name: 'QA', idempotencyKey: randomUUID() })
      .expect(201)
  ).body;
  const inv = (
    await call('post', `/families/${family.id}/invites`)
      .send({ idempotencyKey: randomUUID() })
      .expect(201)
  ).body;
  await call('post', '/invites/accept', member)
    .send({ token: inv.token })
    .expect(200);
  await c.source
    .query(`INSERT INTO catalog_items(id,kind,title,description,min_age_months,max_age_months,duration_minutes,details,source,published)
    SELECT gen_random_uuid(),'place','QA place '||n,'Test fixture',0,72,10,'{}','qa-favorite',true FROM generate_series(1,151) n`);
  [{ id }] = await c.source.query(
    "SELECT id FROM catalog_items WHERE source='qa-favorite' ORDER BY id DESC LIMIT 1",
  );
});
afterAll(async () => {
  await c?.close();
});
it('keeps personal and family status separate and reads updates by another member', async () => {
  for (const path of [personal(), shared()]) {
    const r = await call('get', path).expect(200);
    assertResponse(c.swagger, 'get', '/api/v1' + path, r);
    expect(r.body).toEqual({ contentId: id, favorite: false });
    expect(r.headers['cache-control']).toBe('private, no-store');
  }
  await call('put', personal()).expect(204);
  expect((await call('get', personal()).expect(200)).body.favorite).toBe(true);
  expect(
    (await call('get', personal(), member).expect(200)).body.favorite,
  ).toBe(false);
  expect((await call('get', shared()).expect(200)).body.favorite).toBe(false);
  await call('put', shared(), member).expect(204);
  expect((await call('get', shared()).expect(200)).body.favorite).toBe(true);
  await call('delete', shared(), member).expect(204);
  expect((await call('get', shared()).expect(200)).body.favorite).toBe(false);
});
it('finds a saved item beyond the first 150 entries without fetching pages', async () => {
  await c.source.query(
    "INSERT INTO user_favorites(user_id,content_id) SELECT $1,id FROM catalog_items WHERE source='qa-favorite' ON CONFLICT DO NOTHING",
    [owner.id],
  );
  await c.source.query(
    "INSERT INTO family_place_favorites(family_id,content_id,created_by) SELECT $1,id,$2 FROM catalog_items WHERE source='qa-favorite' ON CONFLICT DO NOTHING",
    [family.id, owner.id],
  );
  for (const path of [personal(), shared()])
    expect((await call('get', path).expect(200)).body.favorite).toBe(true);
  const first = (await call('get', '/users/me/favorites?limit=100').expect(200))
    .body;
  expect(first.items).toHaveLength(100);
  expect(first.items.map((x) => x.id)).not.toContain(id);
});
it('enforces authentication, family membership and published content visibility', async () => {
  await request(c.http)
    .get('/api/v1' + personal())
    .expect(401);
  await call('get', shared(), outsider).expect(404);
  await call('get', '/users/me/favorites/not-a-uuid').expect(400);
  await call('get', `/users/me/favorites/${randomUUID()}`).expect(404);
  await c.source.query('UPDATE catalog_items SET published=false WHERE id=$1', [
    id,
  ]);
  for (const path of [personal(), shared()])
    await call('get', path).expect(404);
  await c.source.query(
    "UPDATE catalog_items SET published=true,kind='play' WHERE id=$1",
    [id],
  );
  await call('get', shared()).expect(404);
  expect((await call('get', personal()).expect(200)).body.favorite).toBe(true);
});
