import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { seedCatalog } from '../dist/content/catalog-seed.js';
import { MediaService } from '../dist/media/media.service.js';

function wav(seconds = 1) {
  const b = Buffer.alloc(44 + 32000 * seconds);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(32000 * seconds, 40);
  return b;
}
const story = '20000000-0000-4000-8000-000000000001';

describe('what stays behind when someone leaves or is removed from a family', () => {
  let ctx, first, second, third, outsider, family;
  const api = (method, path, user) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const invite = async (user, role = 'member') =>
    (
      await api('post', `/families/${family.id}/invites`, user)
        .send({ idempotencyKey: randomUUID(), role })
        .expect(201)
    ).body;
  const accept = (user, token) =>
    api('post', '/invites/accept', user).send({ token });
  const preview = (user, token) =>
    api('post', '/invites/preview', user).send({ token });
  const state = async (id) =>
    (
      await ctx.source.query(
        `SELECT CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked' ELSE 'open' END AS state FROM family_invites WHERE id=$1`,
        [id],
      )
    )[0].state;
  beforeAll(async () => {
    ctx = await createApiContext('membership');
    first = await ctx.user('first');
    second = await ctx.user('second');
    third = await ctx.user('third');
    outsider = await ctx.user('outsider');
    await seedCatalog(ctx.source);
    family = (
      await api('post', '/families', first)
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await accept(second, (await invite(first, 'owner')).token).expect(200);
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('revokes the invitations a removed owner issued, so they cannot return as an owner', async () => {
    const reserve = await invite(first, 'owner');
    const forFriend = await invite(first);
    const bySecond = await invite(second);
    await api(
      'delete',
      `/families/${family.id}/members/${first.id}`,
      second,
    ).expect(204);
    await api('get', `/families/${family.id}`, first).expect(404);
    await preview(first, reserve.token).expect(404);
    await accept(first, reserve.token).expect(404);
    await accept(outsider, forFriend.token).expect(404);
    await api('get', `/families/${family.id}`, first).expect(404);
    expect(await state(reserve.id)).toBe('revoked');
    expect(await state(forFriend.id)).toBe('revoked');
    // Invitations of the owners who remain are untouched.
    expect(await state(bySecond.id)).toBe('open');
    const listed = (
      await api('get', `/families/${family.id}/invites`, second).expect(200)
    ).body.items;
    expect(listed.find((item) => item.id === reserve.id).state).toBe('revoked');
    await accept(first, bySecond.token).expect(200);
    expect(
      (await api('get', '/families', first).expect(200)).body[0].role,
    ).toBe('member');
  });

  it('revokes the invitations of an owner who is demoted', async () => {
    await api('patch', `/families/${family.id}/members/${first.id}`, second)
      .send({ role: 'owner' })
      .expect(204);
    const issued = await invite(first, 'owner');
    await api('patch', `/families/${family.id}/members/${first.id}`, second)
      .send({ role: 'member' })
      .expect(204);
    expect(await state(issued.id)).toBe('revoked');
    await accept(outsider, issued.token).expect(404);
  });

  it('refuses an older invitation whose issuer is no longer an owner', async () => {
    await api('patch', `/families/${family.id}/members/${first.id}`, second)
      .send({ role: 'owner' })
      .expect(204);
    const old = await invite(first, 'owner');
    // As left by a removal made before invitations were revoked with it.
    await ctx.source.query(
      "UPDATE family_members SET role='member' WHERE family_id=$1 AND user_id=$2",
      [family.id, first.id],
    );
    expect(await state(old.id)).toBe('open');
    await preview(outsider, old.token).expect(404);
    await accept(outsider, old.token).expect(404);
    expect((await api('get', '/families', outsider).expect(200)).body).toEqual(
      [],
    );
  });

  it('lets a member leave on their own while the last owner cannot', async () => {
    await accept(third, (await invite(second)).token).expect(200);
    await api(
      'delete',
      `/families/${family.id}/members/${third.id}`,
      first,
    ).expect(403);
    expect(
      (
        await api(
          'delete',
          `/families/${family.id}/members/${second.id}`,
          second,
        ).expect(409)
      ).body.code,
    ).toBe('LAST_OWNER');
    await api(
      'delete',
      `/families/${family.id}/members/${first.id}`,
      first,
    ).expect(204);
    await api('get', `/families/${family.id}`, first).expect(404);
    await api(
      'delete',
      `/families/${family.id}/members/${first.id}`,
      first,
    ).expect(404);
    const members = (
      await api('get', `/families/${family.id}`, second).expect(200)
    ).body.members;
    expect(members.map((member) => member.userId).sort()).toEqual(
      [second.id, third.id].sort(),
    );
  });

  it('takes the recordings of a removed member out of the family and removes their files', async () => {
    const upload = async (purpose, user) =>
      (
        await api('post', `/families/${family.id}/media`, user)
          .field('purpose', purpose)
          .field('idempotencyKey', randomUUID())
          .attach('file', wav(purpose === 'voice' ? 60 : 1), {
            filename: 'recording.wav',
            contentType: 'audio/wav',
          })
          .expect(201)
      ).body;
    const path = `/families/${family.id}/stories/${story}/recordings`;
    const clip = await upload('recording', third);
    const sample = await upload('voice', third);
    const kept = await upload('recording', second);
    const recording = (
      await api('post', path, third)
        .send({
          sentenceId: 's1',
          mediaId: clip.id,
          shareWithFamily: true,
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    await api('post', path, second)
      .send({
        sentenceId: 's2',
        mediaId: kept.id,
        shareWithFamily: true,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    expect((await api('get', path, second).expect(200)).body).toHaveLength(2);

    await api(
      'delete',
      `/families/${family.id}/members/${third.id}`,
      second,
    ).expect(204);
    const left = (await api('get', path, second).expect(200)).body;
    expect(left.map((item) => item.mediaId)).toEqual([kept.id]);
    await api('get', `/media/${clip.id}/content`, second).expect(404);
    await api('get', `/media/${kept.id}/content`, second).expect(200);
    const rows = await ctx.source.query(
      'SELECT id,state,storage_key FROM media WHERE id=ANY($1::uuid[])',
      [[clip.id, sample.id]],
    );
    expect(rows.map((row) => row.state)).toEqual(['deleting', 'deleting']);
    expect(await ctx.app.get(MediaService).processPendingDeletions()).toEqual({
      attempted: 2,
      remaining: 0,
    });
    for (const row of rows)
      expect(existsSync(join(ctx.mediaRoot, row.storage_key))).toBe(false);

    // The person who left can still ask for their own recording to be removed.
    await api('delete', `/media/${clip.id}`, third).expect(204);
    await api('delete', `/story-recordings/${recording.id}`, third).expect(204);
    // Someone else's recording stays out of reach.
    await api('delete', `/media/${kept.id}`, third).expect(404);
  });

  it('lets a former member remove a recording that an earlier removal left behind', async () => {
    await accept(third, (await invite(second)).token).expect(200);
    const clip = (
      await api('post', `/families/${family.id}/media`, third)
        .field('purpose', 'recording')
        .field('idempotencyKey', randomUUID())
        .attach('file', wav(), {
          filename: 'recording.wav',
          contentType: 'audio/wav',
        })
        .expect(201)
    ).body;
    const path = `/families/${family.id}/stories/${story}/recordings`;
    const recording = (
      await api('post', path, third)
        .send({
          sentenceId: 's3',
          mediaId: clip.id,
          shareWithFamily: true,
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    // As left by a removal made before recordings were cleaned up with it.
    await ctx.source.query(
      'DELETE FROM family_members WHERE family_id=$1 AND user_id=$2',
      [family.id, third.id],
    );
    expect(
      (await api('get', path, second).expect(200)).body.map((item) => item.id),
    ).toContain(recording.id);
    await api('delete', `/story-recordings/${recording.id}`, third).expect(204);
    await api('delete', `/media/${clip.id}`, third).expect(204);
    expect(
      (await api('get', path, second).expect(200)).body.map((item) => item.id),
    ).not.toContain(recording.id);
    await api('get', `/media/${clip.id}/content`, second).expect(404);
  });
});
