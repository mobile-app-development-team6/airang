import { beforeAll, afterAll, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { communityContext } from './support/community-context.mjs';

let c, ownerDevice, memberDevice;
async function login(user) {
  const result = (
    await request(c.http)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'test-password-only-123' })
      .expect(200)
  ).body;
  return { token: result.accessToken };
}
beforeAll(async () => {
  c = await communityContext('twodevices', true);
  await c.source.query(
    "INSERT INTO catalog_items(id,kind,title,description,min_age_months,max_age_months,duration_minutes,details,source,published) VALUES(gen_random_uuid(),'place','Sync test place','Synthetic fixture',0,72,10,'{}','qa-sync',true)",
  );
  ownerDevice = await login(c.owner);
  memberDevice = await login(c.reader);
});
afterAll(async () => {
  await c?.close();
});
it('lets the administrator on another session see an invitation accepted by the regular member', async () => {
  const invite = (
    await c
      .auth('post', `/families/${c.family.id}/invites`)
      .send({ idempotencyKey: randomUUID() })
      .expect(201)
  ).body;
  await c
    .auth('post', '/invites/accept', memberDevice)
    .send({ token: invite.token })
    .expect(200);
  const lookup = await c
    .auth('get', `/families/${c.family.id}/invites/${invite.id}`, ownerDevice)
    .expect(200);
  expect(lookup.body).toMatchObject({ id: invite.id, state: 'used' });
  expect(lookup.body.usedAt).not.toBeNull();
  expect(lookup.body).not.toHaveProperty('token');
  await c
    .auth('get', `/families/${c.family.id}/invites/${invite.id}`, memberDevice)
    .expect(403);
});
it('reflects family favorites across accounts while keeping personal favorites separate', async () => {
  const [place] = (await c.auth('get', '/places').expect(200)).body.items;
  const path = `/families/${c.family.id}/favorite-places/${place.id}`;
  await c.auth('put', path, ownerDevice).expect(204);
  expect(
    (await c.auth('get', path, memberDevice).expect(200)).body.favorite,
  ).toBe(true);
  const personal = `/users/me/favorites/${place.id}`;
  expect(
    (await c.auth('get', personal, memberDevice).expect(200)).body.favorite,
  ).toBe(false);
  await c.auth('delete', path, memberDevice).expect(204);
  expect(
    (await c.auth('get', path, ownerDevice).expect(200)).body.favorite,
  ).toBe(false);
});
it('recovers the published review by activity and restores a member helpful choice after logout and login', async () => {
  expect(
    (
      await c
        .auth('get', `/families/${c.family.id}/review-policy`, memberDevice)
        .expect(200)
    ).body.enabled,
  ).toBe(true);
  const review = await c.publish();
  expect(
    (
      await c
        .auth(
          'get',
          `/families/${c.family.id}/activities/${review.activity.id}/review`,
          ownerDevice,
        )
        .expect(200)
    ).body.review,
  ).toMatchObject({ id: review.id, state: 'published', photoMediaIds: [] });
  await c
    .auth('put', `/reviews/${review.id}/helpful`, memberDevice)
    .expect(204);
  await c.auth('post', '/auth/logout', memberDevice).expect(204);
  await c
    .auth('get', `/reviews/${review.id}/helpful`, memberDevice)
    .expect(401);
  memberDevice = await login(c.reader);
  expect(
    (
      await c
        .auth('get', `/reviews/${review.id}/helpful`, memberDevice)
        .expect(200)
    ).body,
  ).toEqual({ reviewId: review.id, helpful: true, helpfulCount: 1 });
  await c
    .auth('delete', `/reviews/${review.id}/helpful`, memberDevice)
    .expect(204);
  expect(
    (await c.auth('get', `/reviews/${review.id}/helpful`, c.reader).expect(200))
      .body,
  ).toEqual({ reviewId: review.id, helpful: false, helpfulCount: 0 });
});
