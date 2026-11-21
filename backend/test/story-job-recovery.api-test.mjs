import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { AiError } from '../dist/ai/ai.contract.js';
import { seedCatalog } from '../dist/content/catalog-seed.js';

/** Fails on demand the way a real AI service does: every sentence, a lost job, or a slow status read. */
class FailingAi extends MockAiAdapter {
  calls = [];
  failAll = false;
  partial = false;
  queued = false;
  pollFail = false;
  lost = false;
  submitting = false;
  async synthesize(input) {
    this.calls.push(structuredClone(input));
    // The mock reads its own job back; only status polls are made to fail.
    this.submitting = true;
    try {
      return this.transform(await super.synthesize(input));
    } finally {
      this.submitting = false;
    }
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
    const failed = (s) => ({
      sentenceId: s.sentenceId,
      status: 'failed',
      errorCode: 'MOCK_FAILED',
    });
    if (this.failAll)
      return {
        ...result,
        status: 'failed',
        sentences: result.sentences.map(failed),
      };
    if (this.partial && result.sentences.length > 1)
      return {
        ...result,
        status: 'partial',
        sentences: result.sentences.map((s, i) => (i % 2 ? failed(s) : s)),
      };
    return result;
  }
  async getJob(id) {
    if (this.submitting) return super.getJob(id);
    if (this.lost) throw new AiError('NOT_FOUND');
    if (this.pollFail) throw new AiError('UNAVAILABLE', true);
    return this.transform(await super.getJob(id));
  }
  /** What a restart without its database does to the jobs the service knew. */
  forgetJobs() {
    this.jobs.clear();
    for (const key of this.requests.keys())
      if (key.startsWith('job:')) this.requests.delete(key);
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
const story = '20000000-0000-4000-8000-000000000001';
async function prepare(prefix, config) {
  const adapter = new FailingAi();
  const ctx = await createApiContext(prefix, {
    aiMode: 'mock',
    aiAdapter: adapter,
    config,
  });
  const owner = await ctx.user('owner');
  await seedCatalog(ctx.source);
  const auth = (method, path) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const family = (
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
  await auth('post', `/families/${family.id}/voices`)
    .send({
      sampleMediaId: sample.id,
      consent: true,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    })
    .expect(202);
  await auth('put', `/families/${family.id}/stories/${story}/casting`)
    .send({
      version: 0,
      assignments: ['narrator', 'bear', 'rabbit'].map((roleId) => ({
        roleId,
        memberId: owner.id,
      })),
    })
    .expect(200);
  return {
    adapter,
    ctx,
    auth,
    create: (key = randomUUID()) =>
      auth('post', `/families/${family.id}/stories/${story}/jobs`).send({
        idempotencyKey: key,
      }),
    retry: (id) =>
      auth('post', `/story-jobs/${id}/retry`).send({
        idempotencyKey: randomUUID(),
      }),
    read: async (id) =>
      (await auth('get', `/story-jobs/${id}`).expect(200)).body,
    /** Starts every test from no reusable job, as an expired cache does. */
    expire: () =>
      ctx.source.query(
        "UPDATE story_jobs SET expires_at=now()-interval '1 second' WHERE state<>'invalidated'",
      ),
  };
}

describe('story jobs recover from failures of the AI service', () => {
  let t;
  beforeAll(async () => {
    t = await prepare('jobrecovery');
  });
  afterAll(async () => {
    await t?.ctx.close();
  });

  it('replaces a job in which every sentence failed once a new request key arrives', async () => {
    t.adapter.failAll = true;
    const key = randomUUID();
    const dead = (await t.create(key).expect(202)).body;
    expect(dead.state).toBe('failed');
    expect(dead.expiresAt).toBeNull();
    expect((await t.retry(dead.id).expect(202)).body.attemptNumber).toBe(2);
    expect((await t.retry(dead.id).expect(202)).body.attemptNumber).toBe(3);
    expect((await t.retry(dead.id).expect(409)).body.code).toBe('RETRY_LIMIT');
    // The same request is still the same job.
    expect((await t.create(key).expect(202)).body.id).toBe(dead.id);

    t.adapter.failAll = false;
    const fresh = (await t.create().expect(202)).body;
    expect(fresh.id).not.toBe(dead.id);
    expect(fresh.state).toBe('completed');
    expect(fresh.attemptNumber).toBe(1);
    expect(await t.read(dead.id)).toMatchObject({
      state: 'invalidated',
      errorCode: 'SUPERSEDED',
    });
    expect((await t.retry(dead.id).expect(409)).body.code).toBe(
      'STORY_JOB_INVALIDATED',
    );
    // A job that has audio is shared as before.
    expect((await t.create().expect(202)).body.id).toBe(fresh.id);
  });

  it('keeps a partly completed job for a new request key', async () => {
    await t.expire();
    t.adapter.partial = true;
    const partial = (await t.create().expect(202)).body;
    expect(partial.state).toBe('partial');
    expect((await t.create().expect(202)).body.id).toBe(partial.id);
    t.adapter.partial = false;
  });

  it('submits the attempt again when the AI service no longer knows the job', async () => {
    await t.expire();
    t.adapter.queued = true;
    const job = (await t.create().expect(202)).body;
    expect(job.state).toBe('queued');
    const upstream = t.adapter.calls.at(-1).idempotencyKey;
    const calls = t.adapter.calls.length;

    t.adapter.forgetJobs();
    t.adapter.queued = false;
    const recovered = await t.read(job.id);
    expect(recovered).toMatchObject({
      id: job.id,
      state: 'completed',
      errorCode: null,
      attemptNumber: 1,
    });
    expect(t.adapter.calls).toHaveLength(calls + 1);
    expect(t.adapter.calls.at(-1).idempotencyKey).toBe(upstream);
    expect(t.adapter.calls.at(-1).sentences).toHaveLength(4);
  });

  it('stops submitting again after three tries and lets a new request start over', async () => {
    await t.expire();
    t.adapter.queued = true;
    t.adapter.lost = true;
    const job = (await t.create().expect(202)).body;
    const calls = t.adapter.calls.length;
    for (let i = 0; i < 3; i++)
      expect(await t.read(job.id)).toMatchObject({
        state: 'queued',
        errorCode: null,
      });
    expect(t.adapter.calls).toHaveLength(calls + 3);
    expect(await t.read(job.id)).toMatchObject({
      state: 'failed',
      errorCode: 'NOT_FOUND',
    });
    expect(t.adapter.calls).toHaveLength(calls + 3);
    expect((await t.retry(job.id).expect(409)).body.code).toBe('RETRY_LIMIT');

    t.adapter.queued = false;
    t.adapter.lost = false;
    const fresh = (await t.create().expect(202)).body;
    expect(fresh.id).not.toBe(job.id);
    expect(fresh.state).toBe('completed');
  });

  it('gives the sentences of an earlier attempt a fresh expiry when a retry completes the rest', async () => {
    await t.expire();
    t.adapter.partial = true;
    const job = (await t.create().expect(202)).body;
    expect(job.state).toBe('partial');
    await t.ctx.source.query(
      "UPDATE story_job_sentences SET expires_at=now()+interval '20 seconds' WHERE job_id=$1 AND state='completed'",
      [job.id],
    );
    await t.ctx.source.query(
      "UPDATE story_jobs SET expires_at=now()+interval '20 seconds' WHERE id=$1",
      [job.id],
    );
    t.adapter.partial = false;
    const done = (await t.retry(job.id).expect(202)).body;
    expect(done.state).toBe('completed');
    expect(Date.parse(done.expiresAt) - Date.now()).toBeGreaterThan(200000);
    expect(
      done.sentences.every(
        (s) => Date.parse(s.expiresAt) - Date.now() > 200000,
      ),
    ).toBe(true);
  });
});

describe('story job status polls that fail for a moment', () => {
  let t;
  beforeAll(async () => {
    t = await prepare('jobgrace', { AI_POLL_GRACE_SECONDS: '1' });
  });
  afterAll(async () => {
    await t?.ctx.close();
  });

  it('returns the last known state, and fails the job only when polls keep failing', async () => {
    t.adapter.queued = true;
    const job = (await t.create().expect(202)).body;
    t.adapter.pollFail = true;
    expect(await t.read(job.id)).toMatchObject({
      state: 'queued',
      errorCode: null,
    });
    // A poll that works again forgets the earlier failure.
    t.adapter.pollFail = false;
    expect((await t.read(job.id)).state).toBe('queued');
    t.adapter.pollFail = true;
    expect((await t.read(job.id)).state).toBe('queued');
    await delay(1100);
    expect(await t.read(job.id)).toMatchObject({
      state: 'failed',
      errorCode: 'UNAVAILABLE',
    });

    t.adapter.pollFail = false;
    t.adapter.queued = false;
    expect((await t.retry(job.id).expect(202)).body.state).toBe('running');
    expect(await t.read(job.id)).toMatchObject({
      state: 'completed',
      errorCode: null,
      attemptNumber: 1,
    });
  });
});
