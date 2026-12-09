import { beforeAll, afterAll, it, expect } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
let c, owner, member, other, f;
const call = (m, p, u = owner) =>
  request(c.http)
    [m]('/api/v1' + p)
    .set('Authorization', 'Bearer ' + u.token);
beforeAll(async () => {
  c = await createApiContext('inviteprofile');
  owner = await c.user('owner');
  member = await c.user('member');
  other = await c.user('other');
  f = (
    await call('post', '/families')
      .send({ name: '가족', idempotencyKey: randomUUID() })
      .expect(201)
  ).body;
});
afterAll(async () => {
  await c?.close();
});
it('previews minimal family information without consuming or joining; grants only invited roles', async () => {
  const inv = (
    await call('post', `/families/${f.id}/invites`)
      .send({ idempotencyKey: randomUUID(), role: 'owner' })
      .expect(201)
  ).body;
  for (let n = 0; n < 2; n++) {
    const p = (
      await call('post', '/invites/preview', member)
        .send({ token: inv.token })
        .expect(200)
    ).body;
    expect(p).toEqual({
      familyId: f.id,
      familyName: '가족',
      role: 'owner',
      expiresAt: inv.expiresAt,
      alreadyMember: false,
    });
  }
  expect((await call('get', '/families', member)).body).toEqual([]);
  await call('post', '/invites/accept', member)
    .send({ token: inv.token })
    .expect(200);
  expect((await call('get', '/families', member)).body[0].role).toBe('owner');
  await call('post', '/invites/preview', other)
    .send({ token: inv.token })
    .expect(404);
  const i2 = (
    await call('post', `/families/${f.id}/invites`)
      .send({ idempotencyKey: randomUUID() })
      .expect(201)
  ).body;
  await call('post', '/invites/accept', member)
    .send({ token: i2.token })
    .expect(200);
  expect((await call('get', '/families', member)).body[0].role).toBe('owner');
});
it('revalidates cancellation and expiry after preview and prevents outsider creation', async () => {
  await call('post', `/families/${f.id}/invites`, other)
    .send({ idempotencyKey: randomUUID(), role: 'owner' })
    .expect(404);
  for (const revoke of [true, false]) {
    const inv = (
      await call('post', `/families/${f.id}/invites`)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await call('post', '/invites/preview', other)
      .send({ token: inv.token })
      .expect(200);
    if (revoke)
      await call('delete', `/families/${f.id}/invites/${inv.id}`).expect(204);
    else
      await c.source.query(
        "UPDATE family_invites SET expires_at=now()-interval '1 second' WHERE id=$1",
        [inv.id],
      );
    await call('post', '/invites/accept', other)
      .send({ token: inv.token })
      .expect(revoke ? 404 : 409);
  }
});
it('reads invite state across sessions without exposing tokens, with owner isolation and pagination', async () => {
  const base = `/families/${f.id}/invites`;
  const inv = (
    await call('post', base).send({ idempotencyKey: randomUUID() }).expect(201)
  ).body;
  const read = async () => {
    const r = await call('get', `${base}/${inv.id}`).expect(200);
    assertResponse(c.swagger, 'get', `/api/v1${base}/${inv.id}`, r);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(JSON.stringify(r.body)).not.toMatch(/token|hash|usedBy|createdBy/);
    return r.body;
  };
  expect((await read()).state).toBe('active');
  await call('get', `${base}/${inv.id}`, other).expect(404);
  await call('post', '/invites/accept', other)
    .send({ token: inv.token })
    .expect(200);
  expect((await read()).state).toBe('used');
  await call('get', `${base}/${inv.id}`, other).expect(403);
  await call('get', base, other).expect(403);
  await call('delete', `${base}/${inv.id}`).expect(204);
  expect((await read()).state).toBe('used');
  const cancelled = (
    await call('post', base).send({ idempotencyKey: randomUUID() }).expect(201)
  ).body;
  await call('delete', `${base}/${cancelled.id}`).expect(204);
  expect(
    (await call('get', `${base}/${cancelled.id}`).expect(200)).body.state,
  ).toBe('revoked');
  const expired = (
    await call('post', base).send({ idempotencyKey: randomUUID() }).expect(201)
  ).body;
  await c.source.query(
    "UPDATE family_invites SET expires_at=now()-interval '1 second' WHERE id=$1",
    [expired.id],
  );
  expect(
    (await call('get', `${base}/${expired.id}`).expect(200)).body.state,
  ).toBe('expired');
  const ids = new Set();
  let cursor = '';
  do {
    const r = await call(
      'get',
      `${base}?limit=1${cursor ? '&cursor=' + cursor : ''}`,
    ).expect(200);
    assertResponse(c.swagger, 'get', `/api/v1${base}`, r);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(ids.has(r.body.items[0].id)).toBe(false);
    ids.add(r.body.items[0].id);
    cursor = r.body.nextCursor;
  } while (cursor);
  expect(ids.has(inv.id) && ids.has(cancelled.id) && ids.has(expired.id)).toBe(
    true,
  );
  await call('get', `${base}?cursor=bad`).expect(400);
  await call('get', `${base}/${randomUUID()}`).expect(404);
  const renewed = (
    await call('post', base).send({ idempotencyKey: randomUUID() }).expect(201)
  ).body;
  expect(renewed.token).not.toBe(inv.token);
  expect(
    (await call('get', `${base}/${renewed.id}`).expect(200)).body.state,
  ).toBe('active');
});
it('does not skip invitations whose expiry timestamps differ only below a millisecond', async () => {
  const rows = await c.source.query(
    'SELECT id FROM family_invites WHERE family_id=$1 ORDER BY id',
    [f.id],
  );
  await c.source.query(
    `UPDATE family_invites i SET expires_at=date_trunc('milliseconds',now())+interval '1 day'+n.n*interval '1 microsecond'
    FROM (SELECT id,row_number() OVER(ORDER BY id) AS n FROM family_invites WHERE family_id=$1) n WHERE i.id=n.id`,
    [f.id],
  );
  const seen = [];
  let cursor = '';
  do {
    const page = (
      await call(
        'get',
        `/families/${f.id}/invites?limit=1${cursor ? '&cursor=' + cursor : ''}`,
      ).expect(200)
    ).body;
    seen.push(...page.items.map((i) => i.id));
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen).toHaveLength(rows.length);
  expect(new Set(seen)).toEqual(new Set(rows.map((r) => r.id)));
});
it('persists and clears private profile fields across sessions without exposing them in family or auth payloads', async () => {
  expect((await call('get', '/users/me/profile')).body.addressAs).toBe('');
  const b = {
    displayName: '보호자',
    addressAs: '엄마',
    neighborhood: '동작구',
  };
  expect(
    (await call('patch', '/users/me/profile').send(b).expect(200)).body,
  ).toMatchObject(b);
  expect((await call('get', '/users/me/profile')).body).toMatchObject(b);
  expect((await call('get', '/users/me/profile', other)).body.addressAs).toBe(
    '',
  );
  expect(
    JSON.stringify((await call('get', `/families/${f.id}`)).body),
  ).not.toContain('addressAs');
  await call('patch', '/users/me/profile')
    .send({ addressAs: null })
    .expect(400);
  await call('patch', '/users/me/profile').send({}).expect(400);
  expect(
    (
      await call('patch', '/users/me/profile')
        .send({ addressAs: '', neighborhood: '' })
        .expect(200)
    ).body,
  ).toMatchObject({ addressAs: '', neighborhood: '' });
});
