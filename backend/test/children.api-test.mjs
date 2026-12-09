import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
describe('children and supplies persistence and family access', () => {
  let ctx, owner, member, outsider, family, child, supply;
  const childKey = randomUUID(),
    supplyKey = randomUUID();
  const api = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1/families/${family.id}${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  beforeAll(async () => {
    ctx = await createApiContext('children');
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    outsider = await ctx.user('outsider');
    family = (
      await request(ctx.http)
        .post('/api/v1/families')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const invite = (
      await api('post', '/invites')
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await request(ctx.http)
      .post('/api/v1/invites/accept')
      .set('Authorization', `Bearer ${member.token}`)
      .send({ token: invite.token })
      .expect(200);
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('creates one child for concurrent requests and keeps privacy scoped to the family', async () => {
    const input = {
      nickname: 'Child',
      birthDate: '2022-03-04',
      idempotencyKey: childKey,
    };
    const results = await Promise.all([
      api('post', '/children').send(input),
      api('post', '/children').send(input),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    child = results[0].body;
    expect(results[1].body).toEqual(child);
    expect(
      (await api('get', `/children/${child.id}`, member).expect(200)).body,
    ).toEqual(child);
    await api('get', `/children/${child.id}`, outsider).expect(404);
    await api('post', '/children', member)
      .send({ ...input, idempotencyKey: randomUUID() })
      .expect(403);
    await api('post', '/children')
      .send({ ...input, nickname: 'Different' })
      .expect(409);
  });
  it('rejects invalid dates, null/empty patches and spoofed family IDs', async () => {
    for (const birthDate of [
      '2999-01-01',
      '2023-02-30',
      '2022-03-04T00:00:00Z',
    ])
      await api('post', '/children')
        .send({ nickname: 'Child', birthDate, idempotencyKey: randomUUID() })
        .expect(400);
    await api('patch', `/children/${child.id}`).send({}).expect(400);
    await api('patch', `/children/${child.id}`)
      .send({ nickname: null })
      .expect(400);
    await api('patch', `/children/${child.id}`)
      .send({ familyId: randomUUID() })
      .expect(400);
    const updated = await api('patch', `/children/${child.id}`)
      .send({ nickname: 'New name' })
      .expect(200);
    expect(updated.body.birthDate).toBe('2022-03-04');
    expect(updated.body.nickname).toBe('New name');
    await api('get', `/children/${randomUUID()}`).expect(404);
    await api('patch', `/children/${randomUUID()}`)
      .send({ nickname: 'Missing' })
      .expect(404);
    await api('delete', `/children/${randomUUID()}`).expect(404);
  });
  it('soft deletes children without resurrecting them on delayed creation retries', async () => {
    await api('delete', `/children/${child.id}`).expect(204);
    await api('delete', `/children/${child.id}`).expect(204);
    await api('get', `/children/${child.id}`).expect(404);
    expect((await api('get', '/children').expect(200)).body).toEqual([]);
    expect(
      (
        await ctx.source.query('SELECT deleted_at FROM children WHERE id=$1', [
          child.id,
        ])
      )[0].deleted_at,
    ).not.toBeNull();
    await api('post', '/children')
      .send({
        nickname: 'Child',
        birthDate: '2022-03-04',
        idempotencyKey: childKey,
      })
      .expect(409);
  });
  it('lets members manage supplies while enforcing unique names and idempotency', async () => {
    const input = {
      name: 'Paper cups',
      available: true,
      idempotencyKey: supplyKey,
    };
    supply = (await api('post', '/supplies', member).send(input).expect(201))
      .body;
    expect(
      (await api('post', '/supplies', member).send(input).expect(201)).body,
    ).toEqual(supply);
    await api('post', '/supplies')
      .send({ ...input, name: ' PAPER CUPS ', idempotencyKey: randomUUID() })
      .expect(409);
    await api('get', '/supplies', outsider).expect(404);
    await api('patch', `/supplies/${supply.id}`, outsider)
      .send({ available: false })
      .expect(404);
    expect(
      (
        await api('patch', `/supplies/${supply.id}`, member)
          .send({ available: false })
          .expect(200)
      ).body.available,
    ).toBe(false);
    await api('patch', `/supplies/${supply.id}`)
      .send({ available: null })
      .expect(400);
  });
  it('soft deletes supplies and prevents delayed retries from restoring deleted data', async () => {
    await api('patch', `/supplies/${randomUUID()}`)
      .send({ available: false })
      .expect(404);
    await api('delete', `/supplies/${randomUUID()}`).expect(404);
    await api('delete', `/supplies/${supply.id}`, member).expect(204);
    expect((await api('get', '/supplies').expect(200)).body).toEqual([]);
    await api('post', '/supplies')
      .send({ name: 'Paper cups', available: true, idempotencyKey: supplyKey })
      .expect(409);
    const replacement = (
      await api('post', '/supplies')
        .send({
          name: 'Paper cups',
          available: true,
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    expect(replacement.id).not.toBe(supply.id);
  });
});
