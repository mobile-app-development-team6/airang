import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { HttpAiAdapter } from '../dist/ai/http-ai.adapter.js';
import { seedCatalog } from '../dist/content/catalog-seed.js';

/**
 * A finished job keeps handing out its links. When the AI service restarts
 * without its records those links are dead, and nothing used to notice until
 * they expired. The stand-in below is a real HTTP server that can forget its
 * jobs the way a restarted service does.
 */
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
  const ai = {
    jobs: new Map(),
    calls: [],
    /** Every restart hands out differently named files. */
    generation: 1,
    status: 'completed',
    /** A service that can no longer keep any job: every read is "no such job". */
    amnesia: false,
    forget() {
      this.jobs.clear();
      this.generation += 1;
    },
    view(job) {
      const result = structuredClone(job);
      if (this.status === 'queued') return result;
      result.status = 'completed';
      result.sentences = result.sentences.map((sentence) => ({
        sentenceId: sentence.sentenceId,
        status: 'completed',
        audioUrl: `https://audio.fixture.invalid/v1/audio/g${job.generation}-${sentence.sentenceId}.wav`,
        expiresAt: new Date(Date.now() + 300000).toISOString(),
      }));
      return result;
    },
  };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString();
    const body = text ? JSON.parse(text) : null;
    const id = req.url.split('/').at(-1);
    let result;
    if (req.url === '/v1/voices' && req.method === 'POST')
      result = { voiceId: `voice_${body.idempotencyKey}`, status: 'ready' };
    else if (req.url.startsWith('/v1/voices/'))
      result = {
        voiceId: id,
        status: req.method === 'DELETE' ? 'deleted' : 'ready',
      };
    else if (req.url.startsWith('/v1/voice-registrations/'))
      result = { requestId: id, status: 'cancelled' };
    else if (req.url === '/v1/story-jobs' && req.method === 'POST') {
      ai.calls.push(`POST ${body.idempotencyKey}`);
      const jobId = `job_${body.idempotencyKey}`;
      if (!ai.jobs.has(jobId))
        ai.jobs.set(jobId, {
          jobId,
          generation: ai.generation,
          status: 'queued',
          sentences: body.sentences.map((sentence) => ({
            sentenceId: sentence.sentenceId,
            status: 'pending',
          })),
        });
      result = ai.view(ai.jobs.get(jobId));
      delete result.generation;
    } else if (req.url.startsWith('/v1/story-jobs/')) {
      ai.calls.push(`GET ${id}`);
      if (ai.jobs.has(id) && !ai.amnesia) {
        result = ai.view(ai.jobs.get(id));
        delete result.generation;
      }
    }
    if (!result) {
      res
        .writeHead(404, { 'content-type': 'application/json' })
        .end('{"code":"JOB_NOT_FOUND"}');
      return;
    }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(result));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const ctx = await createApiContext(prefix, {
    aiMode: 'http',
    aiAdapter: new HttpAiAdapter({
      baseUrl: `http://127.0.0.1:${server.address().port}/v1/`,
      apiKey: 'fixture-only-key',
      audioHosts: ['audio.fixture.invalid'],
      allowLocalHttp: true,
      retries: 0,
      timeoutMs: 2000,
    }),
    config,
  });
  await seedCatalog(ctx.source);
  const user = await ctx.user('parent');
  const api = (method, path) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const family = (
    await api('post', '/families')
      .send({ name: 'Family', idempotencyKey: randomUUID() })
      .expect(201)
  ).body;
  const sample = (
    await api('post', `/families/${family.id}/media`)
      .field('purpose', 'voice')
      .field('idempotencyKey', randomUUID())
      .attach('file', wav(), { filename: 'v.wav', contentType: 'audio/wav' })
      .expect(201)
  ).body;
  await api('post', `/families/${family.id}/voices`)
    .send({
      sampleMediaId: sample.id,
      consent: true,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    })
    .expect(202);
  await api('put', `/families/${family.id}/stories/${story}/casting`)
    .send({
      version: 0,
      assignments: ['narrator', 'bear', 'rabbit'].map((roleId) => ({
        roleId,
        memberId: user.id,
      })),
    })
    .expect(200);
  return {
    ai,
    ctx,
    create: async () =>
      (
        await api('post', `/families/${family.id}/stories/${story}/jobs`)
          .send({ idempotencyKey: randomUUID() })
          .expect(202)
      ).body,
    read: async (id) =>
      (await api('get', `/story-jobs/${id}`).expect(200)).body,
    expire: () =>
      ctx.source.query(
        "UPDATE story_jobs SET expires_at=now()-interval '1 second' WHERE state<>'invalidated'",
      ),
    close: async () => {
      await ctx.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
const links = (job) => job.sentences.map((sentence) => sentence.audioUrl);

describe('links of a finished job after the AI service lost its records', () => {
  let t;
  beforeAll(async () => {
    // Checked on every read here; the interval has its own case below.
    t = await prepare('joblinks', { AI_LINK_CHECK_SECONDS: '0' });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('a status read notices the lost job, submits it again and hands out new links', async () => {
    const job = await t.create();
    expect(job).toMatchObject({ state: 'completed', audioReady: true });
    const before = links(job);
    expect(before.every((url) => url.includes('/g1-'))).toBe(true);
    const upstream = t.ai.calls.at(-1).replace('POST ', '');
    // While the service still knows the job nothing changes.
    expect(links(await t.read(job.id))).toEqual(before);

    t.ai.forget();
    t.ai.status = 'queued';
    const waiting = await t.read(job.id);
    expect(waiting).toMatchObject({
      id: job.id,
      state: 'queued',
      errorCode: null,
      audioReady: false,
      attemptNumber: 1,
    });
    // The dead links are gone at once, not when they expire.
    expect(links(waiting)).toEqual([null, null, null, null]);
    expect(t.ai.calls.slice(-2)).toEqual([
      `GET job_${upstream}`,
      `POST ${upstream}`,
    ]);

    t.ai.status = 'completed';
    const again = await t.read(job.id);
    expect(again).toMatchObject({
      id: job.id,
      state: 'completed',
      audioReady: true,
    });
    expect(links(again).every((url) => url.includes('/g2-'))).toBe(true);
  });

  it('asking to prepare again checks the finished job at once instead of returning it as it is', async () => {
    await t.expire();
    const job = await t.create();
    const calls = t.ai.calls.length;
    // Still there: the same job comes back after one cheap look.
    expect((await t.create()).id).toBe(job.id);
    expect(t.ai.calls.slice(calls)).toEqual([
      t.ai.calls[calls - 1].replace('POST ', 'GET job_'),
    ]);

    t.ai.forget();
    const renewed = await t.create();
    expect(renewed).toMatchObject({
      id: job.id,
      state: 'completed',
      audioReady: true,
    });
    expect(links(renewed)).not.toEqual(links(job));
    expect(
      await t.ctx.source.query(
        'SELECT count(*)::int AS n FROM story_jobs WHERE id=$1',
        [job.id],
      ),
    ).toEqual([{ n: 1 }]);
  });

  it('stops submitting after three tries and ends the job like an expired one', async () => {
    await t.expire();
    const job = await t.create();
    t.ai.amnesia = true;
    const posts = () => t.ai.calls.filter((c) => c.startsWith('POST')).length;
    const before = posts();
    for (let n = 0; n < 3; n++)
      expect((await t.read(job.id)).state).toBe('completed');
    expect(posts() - before).toBe(3);
    expect(await t.read(job.id)).toMatchObject({
      state: 'invalidated',
      errorCode: 'CACHE_EXPIRED',
      audioReady: false,
    });
    expect(posts() - before).toBe(3);
    t.ai.amnesia = false;
    const fresh = await t.create();
    expect(fresh.id).not.toBe(job.id);
    expect(fresh).toMatchObject({ state: 'completed', audioReady: true });
  });
});

describe('how often a finished job is checked', () => {
  let t;
  beforeAll(async () => {
    t = await prepare('joblinkpace');
  });
  afterAll(async () => {
    await t?.close();
  });

  it('is not asked about again within the interval, so reading a job stays cheap', async () => {
    const job = await t.create();
    const calls = t.ai.calls.length;
    for (let n = 0; n < 5; n++) await t.read(job.id);
    expect(t.ai.calls).toHaveLength(calls);
    // Past the interval (30 s by default) the next read looks once.
    t.ai.forget();
    expect((await t.read(job.id)).state).toBe('completed');
    expect(t.ai.calls).toHaveLength(calls);
  });
});
