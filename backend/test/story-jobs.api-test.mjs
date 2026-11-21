import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { AiError } from '../dist/ai/ai.contract.js';
import { seedCatalog } from '../dist/content/catalog-seed.js';
class ControlledAi extends MockAiAdapter {
  calls = [];
  partial = false;
  timeout = false;
  queued = false;
  pollFail = false;
  /** @type {Promise<void>|null} */
  hold = null;
  /** @type {(()=>void)|null} */
  entered = null;
  /** @type {Promise<void>|null} */
  pollHold = null;
  /** @type {(()=>void)|null} */
  pollEntered = null;
  async synthesize(input) {
    this.calls.push(structuredClone(input));
    if (this.hold) {
      this.entered?.();
      await this.hold;
    }
    const result = await super.synthesize(input);
    if (this.timeout) throw new AiError('TIMEOUT', true);
    return this.transform(result);
  }
  transform(result) {
    if (this.queued)
      return {
        ...result,
        status: 'queued',
        sentences: result.sentences.map((s) => ({
          sentenceId: s.sentenceId,
          status: 'pending',
        })),
      };
    if (this.partial && result.sentences.length > 1)
      return {
        ...result,
        status: 'partial',
        sentences: result.sentences.map((s, i) =>
          i % 2
            ? {
                sentenceId: s.sentenceId,
                status: 'failed',
                errorCode: 'MOCK_FAILED',
              }
            : s,
        ),
      };
    return result;
  }
  async getJob(id) {
    if (this.pollHold) {
      this.pollEntered?.();
      await this.pollHold;
      throw new AiError('UNAVAILABLE', true);
    }
    if (this.pollFail) throw new AiError('UNAVAILABLE', true);
    return this.transform(await super.getJob(id));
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
describe('persisted family story jobs and cache invalidation', () => {
  const adapter = new ControlledAi();
  let ctx, owner, outsider, family, voice;
  const story = '20000000-0000-4000-8000-000000000001';
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const create = (key = randomUUID()) =>
    auth('post', `/families/${family.id}/stories/${story}/jobs`).send({
      idempotencyKey: key,
    });
  const retry = (id, key = randomUUID()) =>
    auth('post', `/story-jobs/${id}/retry`).send({ idempotencyKey: key });
  const expire = () =>
    ctx.source.query(
      "UPDATE story_jobs SET expires_at=now()-interval '1 second' WHERE state<>'invalidated'",
    );
  beforeAll(async () => {
    ctx = await createApiContext('jobs', {
      aiMode: 'mock',
      aiAdapter: adapter,
      // These cases fail a poll at once; the grace period has its own test.
      config: { AI_POLL_GRACE_SECONDS: '0' },
    });
    owner = await ctx.user('owner');
    outsider = await ctx.user('outsider');
    await seedCatalog(ctx.source);
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const sample = (
      await auth('post', `/families/${family.id}/media`)
        .field('purpose', 'voice')
        .field('idempotencyKey', randomUUID())
        .attach('file', wav(), {
          filename: 'voice.wav',
          contentType: 'audio/wav',
        })
        .expect(201)
    ).body;
    voice = (
      await auth('post', `/families/${family.id}/voices`)
        .send({
          sampleMediaId: sample.id,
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
  it('requires complete casting with ready consented voices and rejects caller-supplied text', async () => {
    await create().expect(409);
    await auth('post', `/families/${family.id}/stories/${story}/jobs`)
      .send({ idempotencyKey: randomUUID(), sentences: [] })
      .expect(400);
    await auth('put', `/families/${family.id}/stories/${story}/casting`)
      .send({
        version: 0,
        assignments: ['narrator', 'bear', 'rabbit'].map((roleId) => ({
          roleId,
          memberId: owner.id,
        })),
      })
      .expect(200);
  });
  it('shares a single persisted generation for concurrent keys and never exposes fake playable audio', async () => {
    const before = adapter.calls.length;
    const responses = await Promise.all([create(), create()]);
    expect(responses.map((r) => r.status)).toEqual([202, 202]);
    const job = responses[0].body;
    expect(responses[1].body.id).toBe(job.id);
    expect(adapter.calls.length - before).toBe(1);
    const result = (await auth('get', `/story-jobs/${job.id}`).expect(200))
      .body;
    expect(result.state).toBe('completed');
    expect(result.simulated).toBe(true);
    expect(result.audioReady).toBe(false);
    expect(result.sentences).toHaveLength(4);
    expect(result.sentences.every((s) => s.audioUrl === null)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(
      /voice_profile_id|external_voice_id|mock.invalid/,
    );
    await auth('get', `/story-jobs/${job.id}`, outsider).expect(404);
    const casting = (
      await auth(
        'get',
        `/families/${family.id}/stories/${story}/casting`,
      ).expect(200)
    ).body;
    await auth('put', `/families/${family.id}/stories/${story}/casting`)
      .send({ version: casting.version, assignments: casting.assignments })
      .expect(200);
    expect((await create().expect(202)).body.id).toBe(job.id);
  });
  it('retries only failed sentences and preserves completed results across bounded attempts', async () => {
    await expire();
    adapter.partial = true;
    let result = (await create().expect(202)).body;
    const id = result.id;
    expect(result.state).toBe('partial');
    expect(
      result.sentences.filter((s) => s.state === 'completed'),
    ).toHaveLength(2);
    result = (await retry(id).expect(202)).body;
    expect(adapter.calls.at(-1).sentences).toHaveLength(2);
    expect(result.attemptNumber).toBe(2);
    const key = randomUUID();
    result = (await retry(id, key).expect(202)).body;
    expect(adapter.calls.at(-1).sentences).toHaveLength(1);
    expect(result.state).toBe('completed');
    expect(result.attemptNumber).toBe(3);
    const calls = adapter.calls.length;
    await retry(id, key).expect(202);
    expect(adapter.calls).toHaveLength(calls);
    adapter.partial = false;
  });
  it('reuses the same upstream key after ambiguous timeout rather than creating duplicate synthesis', async () => {
    await expire();
    adapter.timeout = true;
    const key = randomUUID();
    const initial = (await create(key).expect(202)).body;
    expect(initial.state).toBe('failed');
    expect(initial.errorCode).toBe('TIMEOUT');
    const original = adapter.calls.at(-1).idempotencyKey;
    expect((await create(key).expect(202)).body.id).toBe(initial.id);
    adapter.timeout = false;
    const recovered = (await retry(initial.id).expect(202)).body;
    expect(recovered.state).toBe('completed');
    expect(recovered.attemptNumber).toBe(1);
    expect(adapter.calls.at(-1).idempotencyKey).toBe(original);
  });
  it('polls queued jobs and invalidates stale source text without changing previous request identity', async () => {
    await expire();
    adapter.queued = true;
    const key = randomUUID();
    const job = (await create(key).expect(202)).body;
    expect(job.state).toBe('queued');
    const calls = adapter.calls.length;
    await retry(job.id).expect(202);
    expect(adapter.calls).toHaveLength(calls);
    adapter.pollFail = true;
    expect(
      (await auth('get', `/story-jobs/${job.id}`).expect(200)).body.errorCode,
    ).toBe('UNAVAILABLE');
    adapter.pollFail = false;
    await retry(job.id).expect(202);
    adapter.queued = false;
    expect(
      (await auth('get', `/story-jobs/${job.id}`).expect(200)).body.state,
    ).toBe('completed');
    await ctx.source.query(
      "UPDATE story_sentences SET text=text||' 추가' WHERE story_id=$1 AND sentence_id='s1'",
      [story],
    );
    expect(
      (await auth('get', `/story-jobs/${job.id}`).expect(200)).body.state,
    ).toBe('invalidated');
    expect((await create(key).expect(202)).body.id).toBe(job.id);
    expect((await create().expect(202)).body.id).not.toBe(job.id);
  });
  it('does not regress a completed job when an older concurrent poll fails late', async () => {
    await expire();
    adapter.queued = true;
    const job = (await create().expect(202)).body;
    let release;
    const entered = new Promise((resolve) => {
      adapter.pollEntered = resolve;
    });
    adapter.pollHold = new Promise((resolve) => {
      release = resolve;
    });
    const late = auth('get', `/story-jobs/${job.id}`).then(
      (response) => response,
    );
    await entered;
    adapter.pollHold = null;
    adapter.queued = false;
    expect(
      (await auth('get', `/story-jobs/${job.id}`).expect(200)).body.state,
    ).toBe('completed');
    release();
    expect((await late).body.state).toBe('completed');
    expect(
      (await auth('get', `/story-jobs/${job.id}`).expect(200)).body.errorCode,
    ).toBeNull();
  });
  it('revocation immediately invalidates every derived cache and prevents retry or late audio exposure', async () => {
    await expire();
    let release;
    const entered = new Promise((resolve) => {
      adapter.entered = resolve;
    });
    adapter.hold = new Promise((resolve) => {
      release = resolve;
    });
    const pending = create().then((response) => response);
    await entered;
    const [job] = await ctx.source.query(
      "SELECT id FROM story_jobs WHERE state='queued' ORDER BY created_at DESC LIMIT 1",
    );
    await auth('delete', `/voices/${voice.id}`).expect(200);
    release();
    expect((await pending).body.state).toBe('invalidated');
    adapter.hold = null;
    const [row] = await ctx.source.query(
      'SELECT state FROM story_jobs WHERE id=$1',
      [job.id],
    );
    expect(row.state).toBe('invalidated');
    const result = (await auth('get', `/story-jobs/${job.id}`).expect(200))
      .body;
    expect(result.sentences.every((s) => s.audioUrl === null)).toBe(true);
    await retry(job.id).expect(409);
    await create().expect(409);
    expect(
      await ctx.source.query(
        'SELECT audio_url FROM story_job_sentences WHERE audio_url IS NOT NULL',
      ),
    ).toHaveLength(0);
  });
});
