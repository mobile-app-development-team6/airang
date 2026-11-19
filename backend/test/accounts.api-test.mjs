import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { AiError } from '../dist/ai/ai.contract.js';
import { AccountsService } from '../dist/accounts/accounts.service.js';
class ControlledAi extends MockAiAdapter {
  failDeletion = true;
  async deleteVoice(id) {
    if (this.failDeletion) throw new AiError('UNAVAILABLE', true);
    return super.deleteVoice(id);
  }
}
function wav() {
  const b = Buffer.alloc(44 + 32000 * 60);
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
  b.writeUInt32LE(32000 * 60, 40);
  return b;
}
describe('account erasure, durable external cleanup and retained family isolation', () => {
  const adapter = new ControlledAi();
  let ctx,
    owner,
    member,
    solo,
    family,
    child,
    activity,
    media,
    voice,
    receipt,
    storageKey;
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const remove = (user = owner, extra = {}) =>
    auth('delete', '/users/me', user).send({
      password: 'test-password-only-123',
      confirm: true,
      ...extra,
    });
  beforeAll(async () => {
    ctx = await createApiContext('accounts', {
      aiMode: 'mock',
      aiAdapter: adapter,
    });
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    solo = await ctx.user('solo');
    family = (
      await auth('post', '/families')
        .send({ name: 'Retained family', idempotencyKey: randomUUID() })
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
    const invite = (
      await auth('post', `/families/${family.id}/invites`)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await auth('post', '/invites/accept', member)
      .send({ token: invite.token })
      .expect(200);
    const input = {
      kind: 'memory',
      childId: child.id,
      title: 'Personal memory',
      durationSeconds: 62,
      reaction: '즐거워요',
      idempotencyKey: randomUUID(),
    };
    await auth('post', `/families/${family.id}/activities`)
      .send(input)
      .expect(201);
    activity = (
      await auth('post', `/families/${family.id}/activities`, member)
        .send({
          ...input,
          title: 'Other member memory',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    media = (
      await auth('post', `/families/${family.id}/media`)
        .field('purpose', 'voice')
        .field('idempotencyKey', randomUUID())
        .attach('file', wav(), {
          filename: 'voice.wav',
          contentType: 'audio/wav',
        })
        .expect(201)
    ).body;
    [{ storage_key: storageKey }] = await ctx.source.query(
      'SELECT storage_key FROM media WHERE id=$1',
      [media.id],
    );
    voice = (
      await auth('post', `/families/${family.id}/voices`)
        .send({
          sampleMediaId: media.id,
          consent: true,
          shareWithFamily: true,
          idempotencyKey: randomUUID(),
        })
        .expect(202)
    ).body;
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('requires fresh password, confirmation and ownership transfer without changing any data on failure', async () => {
    await remove(owner, { password: 'wrong-password-only-123' }).expect(401);
    await remove(owner, { confirm: false }).expect(400);
    expect((await remove().expect(409)).body.code).toBe(
      'TRANSFER_FAMILY_OWNERSHIP',
    );
    await auth('get', '/users/me').expect(200);
    await auth('patch', `/families/${family.id}/members/${member.id}`)
      .send({ role: 'owner' })
      .expect(204);
  });
  it('erases credentials immediately and physically removes samples while external deletion remains tracked', async () => {
    receipt = (await remove().expect(202)).body;
    expect(receipt.state).toBe('failed');
    expect(receipt.errorCode).toBe('VOICE_DELETE_PENDING');
    expect(receipt.receipt).toHaveLength(43);
    await auth('get', '/users/me').expect(401);
    await auth('get', `/media/${media.id}/content`, member).expect(404);
    await request(ctx.http)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@example.test', password: 'test-password-only-123' })
      .expect(401);
    expect(
      await ctx.source.query('SELECT id FROM users WHERE id=$1', [owner.id]),
    ).toHaveLength(0);
    expect(
      await ctx.source.query('SELECT id FROM auth_sessions WHERE user_id=$1', [
        owner.id,
      ]),
    ).toHaveLength(0);
    await expect(access(join(ctx.mediaRoot, storageKey))).rejects.toMatchObject(
      { code: 'ENOENT' },
    );
    const [profile] = await ctx.source.query(
      'SELECT owner_id,state,revoked_at FROM voice_profiles WHERE id=$1',
      [voice.id],
    );
    expect(profile.owner_id).toBeNull();
    expect(profile.state).toBe('deletion_failed');
    expect(profile.revoked_at).not.toBeNull();
    const list = (
      await auth('get', `/families/${family.id}/activities`, member).expect(200)
    ).body;
    expect(list.items.map((item) => item.id)).toEqual([activity.id]);
    await auth('get', `/families/${family.id}/children`, member).expect(200);
  });
  it('requires the secret receipt for status and safely resumes deletion without the removed account', async () => {
    const path = `/api/v1/account-deletions/${receipt.id}`;
    await request(ctx.http).get(path).expect(404);
    await request(ctx.http)
      .get(path)
      .set('X-Deletion-Receipt', randomUUID())
      .expect(404);
    expect(
      (
        await request(ctx.http)
          .get(path)
          .set('X-Deletion-Receipt', receipt.receipt)
          .expect(200)
      ).body.state,
    ).toBe('failed');
    adapter.failDeletion = false;
    expect(
      (await ctx.app.get(AccountsService).processPending()).remaining,
    ).toBe(0);
    expect(
      (
        await request(ctx.http)
          .get(path)
          .set('X-Deletion-Receipt', receipt.receipt)
          .expect(200)
      ).body.state,
    ).toBe('completed');
    expect(
      await ctx.source.query('SELECT id FROM voice_profiles WHERE id=$1', [
        voice.id,
      ]),
    ).toHaveLength(0);
    expect(
      await ctx.source.query('SELECT id FROM media WHERE id=$1', [media.id]),
    ).toHaveLength(0);
    await auth(
      'get',
      `/families/${family.id}/activities/${activity.id}`,
      member,
    ).expect(200);
    await auth('get', `/families/${family.id}`, member).expect(200);
    expect(
      JSON.stringify(
        (
          await request(ctx.http)
            .get(path)
            .set('X-Deletion-Receipt', receipt.receipt)
        ).body,
      ),
    ).not.toMatch(/owner|family_id|voice_ids|receipt_hash/);
  });
  it('purges a sole-member family while preserving every unrelated family', async () => {
    const own = (
      await auth('post', '/families', solo)
        .send({ name: 'Only member', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const result = (await remove(solo).expect(202)).body;
    expect(result.state).toBe('completed');
    expect(
      await ctx.source.query('SELECT id FROM families WHERE id=$1', [own.id]),
    ).toHaveLength(0);
    expect(
      await ctx.source.query('SELECT id FROM families WHERE id=$1', [
        family.id,
      ]),
    ).toHaveLength(1);
    await auth('get', '/users/me', member).expect(200);
  });
});
