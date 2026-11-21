import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { AiError } from '../dist/ai/ai.contract.js';
import { VoicesService } from '../dist/voices/voices.service.js';
function wav() {
  const buffer = Buffer.alloc(44 + 32000 * 60);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24);
  buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(32000 * 60, 40);
  return buffer;
}
class ControlledAi extends MockAiAdapter {
  failRegistration = false;
  failDeletion = false;
  pendingRegistration = false;
  lookupError = null;
  failureCode = null;
  /** @type {Promise<void>|null} */
  hold = null;
  /** @type {(()=>void)|null} */
  entered = null;
  async registerVoice(input) {
    this.lastInput = input;
    if (this.hold) {
      this.entered?.();
      await this.hold;
    }
    if (this.failRegistration) throw new AiError('TIMEOUT', true);
    const result = await super.registerVoice(input);
    return this.pendingRegistration ? { ...result, status: 'pending' } : result;
  }
  async deleteVoice(id) {
    if (this.failDeletion) throw new AiError('UNAVAILABLE', true);
    return super.deleteVoice(id);
  }
  async getVoice(id) {
    if (this.lookupError) throw new AiError(this.lookupError, true);
    if (this.failureCode)
      return { voiceId: id, status: 'failed', errorCode: this.failureCode };
    return super.getVoice(id);
  }
  async cancelVoiceRegistration(input) {
    if (this.failDeletion) throw new AiError('UNAVAILABLE', true);
    return super.cancelVoiceRegistration(input);
  }
}
describe('voice consent, persistence, compensation and family revocation', () => {
  const adapter = new ControlledAi();
  let ctx, owner, member, outsider, family, ownerSample, memberSample, voice;
  const key = randomUUID();
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const upload = (user) =>
    auth('post', `/families/${family.id}/media`, user)
      .field('purpose', 'voice')
      .field('idempotencyKey', randomUUID())
      .attach('file', wav(), {
        filename: 'sample.wav',
        contentType: 'audio/wav',
      });
  const register = (user = owner, extra = {}) =>
    auth('post', `/families/${family.id}/voices`, user).send({
      sampleMediaId: ownerSample.id,
      consent: true,
      shareWithFamily: true,
      idempotencyKey: key,
      ...extra,
    });
  beforeAll(async () => {
    ctx = await createApiContext('voices', {
      aiMode: 'mock',
      aiAdapter: adapter,
    });
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    outsider = await ctx.user('outsider');
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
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
    ownerSample = (await upload(owner).expect(201)).body;
    memberSample = (await upload(member).expect(201)).body;
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('requires explicit self/family consent and an enrollment sample owned by the caller', async () => {
    await register(owner, { consent: false }).expect(400);
    await register(owner, { shareWithFamily: false }).expect(400);
    await register(owner, { sampleMediaId: memberSample.id }).expect(403);
    await register(outsider).expect(404);
    await auth('get', `/media/${memberSample.id}/content`).expect(404);
  });
  it('persists one profile for concurrent retries and labels simulation without exposing upstream IDs', async () => {
    const results = await Promise.all([register(), register()]);
    expect(results.map((r) => r.status)).toEqual([202, 202]);
    voice = results[0].body;
    expect(results[1].body.id).toBe(voice.id);
    const current = (await auth('get', `/voices/${voice.id}`).expect(200)).body;
    expect(current.state).toBe('ready');
    expect(current.simulated).toBe(true);
    expect(current.adapterMode).toBe('mock');
    expect(JSON.stringify(current)).not.toMatch(/external_id|sampleMediaId/);
    expect(
      await ctx.source.query(
        'SELECT * FROM voice_profiles WHERE creation_key=$1',
        [key],
      ),
    ).toHaveLength(1);
    await register(owner, { idempotencyKey: randomUUID() }).expect(409);
    await auth('get', `/voices/${voice.id}`, outsider).expect(404);
    await auth('post', `/voices/${voice.id}/retry`, member).expect(403);
  });
  it('revokes on sample deletion and tracks provider deletion failure until a real retry succeeds', async () => {
    await auth('delete', `/media/${ownerSample.id}`).expect(204);
    let row = (
      await ctx.source.query(
        'SELECT state,revoked_at FROM voice_profiles WHERE id=$1',
        [voice.id],
      )
    )[0];
    expect(row.state).toBe('deletion_pending');
    expect(row.revoked_at).not.toBeNull();
    adapter.failDeletion = true;
    // The voice is already revoked, so the request succeeds; the state tells the rest.
    expect(
      (await auth('delete', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('deletion_failed');
    expect(
      (await auth('get', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('deletion_failed');
    adapter.failDeletion = false;
    const cleanup = await ctx.app.get(VoicesService).processPendingDeletions();
    expect(cleanup.deleted).toBe(1);
    expect(cleanup.remaining).toBe(0);
    expect(
      (await auth('delete', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('deleted');
  });
  it('records registration timeout and safely retries the stable upstream request key', async () => {
    ownerSample = (await upload(owner).expect(201)).body;
    adapter.failRegistration = true;
    voice = (
      await register(owner, { idempotencyKey: randomUUID() }).expect(202)
    ).body;
    expect(voice.state).toBe('failed');
    expect(voice.errorCode).toBe('TIMEOUT');
    adapter.failRegistration = false;
    adapter.pendingRegistration = true;
    const retried = (
      await auth('post', `/voices/${voice.id}/retry`).expect(202)
    ).body;
    expect(retried.id).toBe(voice.id);
    expect(retried.state).toBe('pending');
    adapter.lookupError = 'TIMEOUT';
    expect((await auth('get', `/voices/${voice.id}`).expect(503)).body.code).toBe('VOICE_LOOKUP_FAILED');
    expect((await ctx.source.query('SELECT state FROM voice_profiles WHERE id=$1', [voice.id]))[0].state).toBe('pending');
    adapter.lookupError = null;
    expect(
      (await auth('get', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('ready');
    adapter.lookupError = 'UNAVAILABLE';
    await auth('get', `/voices/${voice.id}`).expect(503);
    expect((await ctx.source.query('SELECT state FROM voice_profiles WHERE id=$1', [voice.id]))[0].state).toBe('ready');
    adapter.lookupError = null;
    adapter.failureCode = 'QUOTA_EXCEEDED';
    const failed = (await auth('get', `/voices/${voice.id}`).expect(200)).body;
    expect(failed).toMatchObject({ state: 'failed', errorCode: 'QUOTA_EXCEEDED' });
    adapter.failureCode = null;
    expect(adapter.lastInput.sampleContentType).toBe('audio/wav');
    expect(Buffer.from(adapter.lastInput.sampleBase64, 'base64')).toEqual(
      wav(),
    );
    adapter.pendingRegistration = false;
    await auth('delete', `/voices/${voice.id}`).expect(200);
  });
  it('revokes a removed member and lets that person finish privacy cleanup without family access', async () => {
    const own = (
      await register(member, {
        sampleMediaId: memberSample.id,
        idempotencyKey: randomUUID(),
      }).expect(202)
    ).body;
    expect(own.state).toBe('ready');
    await auth('delete', `/families/${family.id}/members/${member.id}`).expect(
      204,
    );
    const status = (await auth('get', `/voices/${own.id}`, member).expect(200))
      .body;
    expect(status.state).toBe('deletion_pending');
    await auth('get', `/families/${family.id}/voices`, member).expect(404);
    expect(
      (await auth('delete', `/voices/${own.id}`, member).expect(200)).body
        .state,
    ).toBe('deleted');
  });
  it('cancels an in-flight registration by request key and prevents late resurrection', async () => {
    // The sample of the voice deleted above went with it; a new voice needs a new recording.
    await auth('get', `/media/${ownerSample.id}`).expect(404);
    ownerSample = (await upload(owner).expect(201)).body;
    let release;
    const entered = new Promise((resolve) => {
      adapter.entered = resolve;
    });
    adapter.hold = new Promise((resolve) => {
      release = resolve;
    });
    const pending = register(owner, { idempotencyKey: randomUUID() }).then(
      (response) => response,
    );
    await entered;
    const [row] = await ctx.source.query(
      "SELECT id FROM voice_profiles WHERE owner_id=$1 AND state='registering'",
      [owner.id],
    );
    expect(
      (await auth('delete', `/voices/${row.id}`).expect(200)).body.state,
    ).toBe('deleted');
    release();
    const result = await pending;
    expect(result.status).toBe(202);
    expect(result.body.state).toBe('deleted');
    adapter.hold = null;
    await expect(
      adapter.registerVoice(adapter.lastInput),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(
      (
        await ctx.source.query('SELECT state FROM voice_profiles WHERE id=$1', [
          row.id,
        ])
      )[0].state,
    ).toBe('deleted');
  });
});
