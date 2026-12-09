import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';

describe('family isolation, invitation and role lifecycle', () => {
  let ctx, owner, member, outsider, family, invite;
  const key = randomUUID();
  const api = (method, path, user) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  beforeAll(async () => {
    ctx = await createApiContext('family');
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    outsider = await ctx.user('outsider');
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('atomically creates one family for concurrent retries and rejects changed payload', async () => {
    const input = { name: 'Our family', idempotencyKey: key };
    const results = await Promise.all([
      api('post', '/families', owner).send(input),
      api('post', '/families', owner).send(input),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    expect(results[0].body.id).toBe(results[1].body.id);
    family = results[0].body;
    await api('post', '/families', owner)
      .send({ ...input, name: 'Changed' })
      .expect(409);
    expect(await ctx.source.query('SELECT * FROM family_members')).toHaveLength(
      1,
    );
  });
  it('rejects anonymous, cross-family, invalid paths and injected owner roles', async () => {
    await request(ctx.http).get(`/api/v1/families/${family.id}`).expect(401);
    await api('get', `/families/${family.id}`, outsider).expect(404);
    await api('get', '/families/not-a-uuid', owner).expect(400);
    await api('post', '/families', outsider)
      .send({ name: 'Other', idempotencyKey: randomUUID(), role: 'owner' })
      .expect(400);
    expect((await api('get', '/families', outsider).expect(200)).body).toEqual(
      [],
    );
  });
  it('creates a hashed single-use invitation; duplicate creation cannot mint extra tokens', async () => {
    const idempotencyKey = randomUUID();
    invite = (
      await api('post', `/families/${family.id}/invites`, owner)
        .send({ idempotencyKey })
        .expect(201)
    ).body;
    await api('post', `/families/${family.id}/invites`, owner)
      .send({ idempotencyKey })
      .expect(409);
    const [stored] = await ctx.source.query(
      'SELECT token_hash FROM family_invites WHERE id=$1',
      [invite.id],
    );
    expect(stored.token_hash).not.toBe(invite.token);
    expect(stored.token_hash).toHaveLength(64);
    const accepted = await api('post', '/invites/accept', member)
      .send({ token: invite.token })
      .expect(200);
    expect(accepted.body.familyId).toBe(family.id);
    await api('post', '/invites/accept', member)
      .send({ token: invite.token })
      .expect(200);
    await api('post', '/invites/accept', outsider)
      .send({ token: invite.token })
      .expect(409);
    const detail = (
      await api('get', `/families/${family.id}`, member).expect(200)
    ).body;
    expect(detail.members).toHaveLength(2);
    expect(detail.members.find((m) => m.userId === member.id).role).toBe(
      'member',
    );
    expect(JSON.stringify(detail)).not.toMatch(/password|token|email/);
    await api('post', `/families/${family.id}/invites`, member)
      .send({ idempotencyKey: randomUUID() })
      .expect(403);
  });
  it('rejects expired and revoked invitations and serializes competing accepts', async () => {
    await api(
      'delete',
      `/families/${family.id}/invites/${randomUUID()}`,
      owner,
    ).expect(404);
    const expired = (
      await api('post', `/families/${family.id}/invites`, owner)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await ctx.source.query(
      "UPDATE family_invites SET expires_at=now()-interval '1 second' WHERE id=$1",
      [expired.id],
    );
    await api('post', '/invites/accept', outsider)
      .send({ token: expired.token })
      .expect(409);
    const revoked = (
      await api('post', `/families/${family.id}/invites`, owner)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await api(
      'delete',
      `/families/${family.id}/invites/${revoked.id}`,
      owner,
    ).expect(204);
    await api('post', '/invites/accept', outsider)
      .send({ token: revoked.token })
      .expect(404);
    const competing = (
      await api('post', `/families/${family.id}/invites`, owner)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const results = await Promise.all([
      api('post', '/invites/accept', outsider).send({ token: competing.token }),
      api('post', '/invites/accept', owner).send({ token: competing.token }),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
  });
  it('protects the last owner, supports transfer/removal and blocks creation-key privilege resurrection', async () => {
    await api('patch', `/families/${family.id}/members/${owner.id}`, owner)
      .send({ role: 'member' })
      .expect(409);
    await api('patch', `/families/${family.id}/members/${owner.id}`, member)
      .send({ role: 'member' })
      .expect(403);
    await api('patch', `/families/${family.id}/members/${member.id}`, owner)
      .send({ role: 'owner' })
      .expect(204);
    await api(
      'delete',
      `/families/${family.id}/members/${owner.id}`,
      member,
    ).expect(204);
    await api('get', `/families/${family.id}`, owner).expect(404);
    await api('post', '/families', owner)
      .send({ name: 'Our family', idempotencyKey: key })
      .expect(404);
    const members = await ctx.source.query(
      'SELECT user_id,role FROM family_members WHERE family_id=$1',
      [family.id],
    );
    expect(members.some((m) => m.user_id === owner.id)).toBe(false);
  });
});
