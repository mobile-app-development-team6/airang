import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { HttpAiAdapter } from '../dist/ai/http-ai.adapter.js';
import { VoicesService } from '../dist/voices/voices.service.js';
import { seedCatalog } from '../dist/content/catalog-seed.js';

/**
 * What the app is told when the AI service misbehaves. The stand-in below is
 * a real HTTP server spoken to by the real adapter; each case first makes it
 * answer badly, checks the backend's answer and stored state, then lets it
 * answer properly and checks that the same voice or job recovers. Nothing may
 * stay "in progress" for good, and nothing may surface as a 500.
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
const TIMEOUT_MS = 200;

/** Ways a response can be wrong, applied to whichever call is being tested. */
const faults = {
  slow: (res, good) =>
    setTimeout(() => {
      if (!res.destroyed) good();
    }, TIMEOUT_MS * 3),
  empty: (res) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(),
  malformed: (res) =>
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end('{"voiceId":'),
  html: (res) =>
    res
      .writeHead(200, { 'content-type': 'text/html' })
      .end('<html>Bad gateway</html>'),
  wrongTypes: (res) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        voiceId: 123,
        jobId: ['x'],
        status: true,
        sentences: 'none',
      }),
    ),
  unavailable: (res) =>
    res
      .writeHead(503, { 'content-type': 'application/json' })
      .end('{"code":"UNAVAILABLE"}'),
};
const codes = {
  slow: 'TIMEOUT',
  empty: 'INVALID_RESPONSE',
  malformed: 'INVALID_RESPONSE',
  html: 'INVALID_RESPONSE',
  wrongTypes: 'INVALID_RESPONSE',
  unavailable: 'UNAVAILABLE',
};

describe('what the backend answers when the AI service misbehaves', () => {
  let ctx, server, user, family, voice;
  /** The fault for the next matching calls: { on: 'POST /v1/voices', kind: 'slow' } */
  let fault = null;
  let audioHost = 'audio.fixture.invalid';
  let jobStatus = 'completed';
  const voices = new Map();
  const jobs = new Map();
  const calls = [];
  const api = (method, path) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const stored = async (table, id) =>
    (await ctx.source.query(`SELECT * FROM ${table} WHERE id=$1`, [id]))[0];
  const view = (job) => {
    const result = structuredClone(job);
    if (jobStatus === 'queued') return result;
    result.status = 'completed';
    result.sentences = result.sentences.map((sentence) => ({
      sentenceId: sentence.sentenceId,
      status: 'completed',
      audioUrl: `https://${audioHost}/v1/audio/${result.jobId}-${sentence.sentenceId}.wav`,
      expiresAt: new Date(Date.now() + 300000).toISOString(),
    }));
    return result;
  };

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      const body = text ? JSON.parse(text) : null;
      const route = `${req.method} ${req.url.replace(/\/(voices|story-jobs|voice-registrations)\/.+$/, '/$1/:id')}`;
      calls.push({ route, key: req.headers['idempotency-key'] });
      const id = req.url.split('/').at(-1);
      const good = () => {
        let result;
        if (route === 'POST /v1/voices') {
          const voiceId = `voice_${body.idempotencyKey}`;
          voices.set(voiceId, { voiceId, status: 'ready' });
          result = voices.get(voiceId);
        } else if (route === 'GET /v1/voices/:id') result = voices.get(id);
        else if (route === 'DELETE /v1/voices/:id') {
          if (voices.has(id))
            voices.set(id, { voiceId: id, status: 'deleted' });
          result = voices.get(id);
        } else if (route === 'DELETE /v1/voice-registrations/:id')
          result = { requestId: id, status: 'cancelled' };
        else if (route === 'POST /v1/story-jobs') {
          const jobId = `job_${body.idempotencyKey}`;
          if (!jobs.has(jobId))
            jobs.set(jobId, {
              jobId,
              status: 'queued',
              sentences: body.sentences.map((sentence) => ({
                sentenceId: sentence.sentenceId,
                status: 'pending',
              })),
            });
          result = view(jobs.get(jobId));
        } else if (route === 'GET /v1/story-jobs/:id')
          result = jobs.has(id) ? view(jobs.get(id)) : undefined;
        if (!result) {
          res
            .writeHead(404, { 'content-type': 'application/json' })
            .end('{"code":"NOT_FOUND"}');
          return;
        }
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify(result));
      };
      if (fault?.on === route) faults[fault.kind](res, good);
      else good();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    ctx = await createApiContext('aifailures', {
      aiMode: 'http',
      aiAdapter: new HttpAiAdapter({
        baseUrl: `http://127.0.0.1:${server.address().port}/v1/`,
        apiKey: 'fixture-only-key',
        audioHosts: ['audio.fixture.invalid'],
        allowLocalHttp: true,
        retries: 0,
        timeoutMs: TIMEOUT_MS,
      }),
    });
    await seedCatalog(ctx.source);
    user = await ctx.user('parent');
    family = (
      await api('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
  });
  afterAll(async () => {
    await ctx?.close();
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it.each(Object.keys(faults))(
    'voice registration, AI answer %s: the voice fails with a code and can be retried',
    async (kind) => {
      fault = { on: 'POST /v1/voices', kind };
      let answer;
      if (!voice) {
        const sample = (
          await api('post', `/families/${family.id}/media`)
            .field('purpose', 'voice')
            .field('idempotencyKey', randomUUID())
            .attach('file', wav(), {
              filename: 'voice.wav',
              contentType: 'audio/wav',
            })
            .expect(201)
        ).body;
        answer = await api('post', `/families/${family.id}/voices`)
          .send({
            sampleMediaId: sample.id,
            consent: true,
            shareWithFamily: true,
            idempotencyKey: randomUUID(),
          })
          .expect(202);
        voice = answer.body;
      } else {
        // The voice is still "failed" from the case before: register it again against this fault.
        answer = await api('post', `/voices/${voice.id}/retry`).expect(202);
      }
      expect(answer.body).toMatchObject({
        id: voice.id,
        state: 'failed',
        errorCode: codes[kind],
      });
      // Never left "registering", and nothing of the bad answer is stored.
      expect(await stored('voice_profiles', voice.id)).toMatchObject({
        state: 'failed',
        external_id: null,
      });
    },
  );

  it('the same voice registers once the AI service answers properly again', async () => {
    fault = null;
    expect(
      (await api('post', `/voices/${voice.id}/retry`).expect(202)).body,
    ).toMatchObject({ id: voice.id, state: 'ready', errorCode: null });
    // Every attempt sent the same upstream request key.
    const keys = calls
      .filter((call) => call.route === 'POST /v1/voices')
      .map((call) => call.key);
    expect(keys).toHaveLength(Object.keys(faults).length + 1);
    expect(new Set(keys)).toEqual(new Set([voice.id]));
  });

  it.each(Object.keys(faults))(
    'voice status, AI answer %s: 503 and the stored state is kept',
    async (kind) => {
      fault = { on: 'GET /v1/voices/:id', kind };
      const answer = await api('get', `/voices/${voice.id}`).expect(503);
      expect(answer.body.code).toBe('VOICE_LOOKUP_FAILED');
      expect((await stored('voice_profiles', voice.id)).state).toBe('ready');
      fault = null;
      expect(
        (await api('get', `/voices/${voice.id}`).expect(200)).body.state,
      ).toBe('ready');
    },
  );

  describe('story jobs', () => {
    const base = () => `/families/${family.id}/stories/${story}`;
    const create = () =>
      api('post', `${base()}/jobs`).send({ idempotencyKey: randomUUID() });
    const retry = (id) =>
      api('post', `/story-jobs/${id}/retry`).send({
        idempotencyKey: randomUUID(),
      });
    const read = async (id) =>
      (await api('get', `/story-jobs/${id}`).expect(200)).body;
    const expire = () =>
      ctx.source.query(
        "UPDATE story_jobs SET expires_at=now()-interval '1 second' WHERE state<>'invalidated'",
      );
    beforeAll(async () => {
      await api('put', `${base()}/casting`)
        .send({
          version: 0,
          assignments: ['narrator', 'bear', 'rabbit'].map((roleId) => ({
            roleId,
            memberId: user.id,
          })),
        })
        .expect(200);
    });

    it.each(Object.keys(faults))(
      'job submission, AI answer %s: the job fails with a code, a retry reuses the upstream key and completes',
      async (kind) => {
        await expire();
        jobStatus = 'completed';
        fault = { on: 'POST /v1/story-jobs', kind };
        const failed = (await create().expect(202)).body;
        expect(failed).toMatchObject({
          state: 'failed',
          errorCode: codes[kind],
          audioReady: false,
        });
        expect(failed.sentences.every((s) => s.audioUrl === null)).toBe(true);
        const key = calls.at(-1).key;
        fault = null;
        const recovered = (await retry(failed.id).expect(202)).body;
        expect(recovered).toMatchObject({
          id: failed.id,
          state: 'completed',
          errorCode: null,
          audioReady: true,
        });
        expect(calls.at(-1)).toEqual({ route: 'POST /v1/story-jobs', key });
      },
    );

    it.each(['slow', 'unavailable'])(
      'job status, AI answer %s: the last known state is returned and the job goes on',
      async (kind) => {
        await expire();
        jobStatus = 'queued';
        const job = (await create().expect(202)).body;
        expect(job.state).toBe('queued');
        fault = { on: 'GET /v1/story-jobs/:id', kind };
        expect(await read(job.id)).toMatchObject({
          state: 'queued',
          errorCode: null,
        });
        fault = null;
        jobStatus = 'completed';
        expect(await read(job.id)).toMatchObject({
          state: 'completed',
          audioReady: true,
        });
      },
    );

    it.each(['empty', 'malformed', 'html', 'wrongTypes'])(
      'job status, AI answer %s: the job fails as INVALID_RESPONSE and a retry resumes it',
      async (kind) => {
        await expire();
        jobStatus = 'queued';
        const job = (await create().expect(202)).body;
        fault = { on: 'GET /v1/story-jobs/:id', kind };
        expect(await read(job.id)).toMatchObject({
          state: 'failed',
          errorCode: 'INVALID_RESPONSE',
        });
        fault = null;
        jobStatus = 'completed';
        expect((await retry(job.id).expect(202)).body.state).toBe('running');
        expect(await read(job.id)).toMatchObject({
          id: job.id,
          state: 'completed',
          audioReady: true,
        });
      },
    );

    it('audio links on a host the backend does not allow are never handed to the app', async () => {
      await expire();
      jobStatus = 'completed';
      audioHost = 'evil.example.test';
      const refused = (await create().expect(202)).body;
      expect(refused).toMatchObject({
        state: 'failed',
        errorCode: 'INVALID_RESPONSE',
      });
      expect(JSON.stringify(refused)).not.toContain('evil.example.test');
      expect(
        await ctx.source.query(
          "SELECT 1 FROM story_job_sentences WHERE audio_url LIKE '%evil.example.test%'",
        ),
      ).toHaveLength(0);
      audioHost = 'audio.fixture.invalid';
      // A new request replaces the failed job instead of returning it.
      const fresh = (await create().expect(202)).body;
      expect(fresh.id).not.toBe(refused.id);
      expect(fresh).toMatchObject({ state: 'completed', audioReady: true });
      expect(
        fresh.sentences.every((s) =>
          s.audioUrl.startsWith('https://audio.fixture.invalid/'),
        ),
      ).toBe(true);
    });
  });

  it.each(Object.keys(faults))(
    'voice deletion, AI answer %s: 200 with deletion_failed, use is revoked at once and the deletion is finished later',
    async (kind) => {
      // One voice per case: a deleted voice takes its recording with it.
      if ((await stored('voice_profiles', voice.id)).state === 'deleted') {
        await ctx.source.query(
          "UPDATE voice_profiles SET state='ready',revoked_at=NULL,deletion_token=NULL WHERE id=$1",
          [voice.id],
        );
        voices.set(`voice_${voice.id}`, {
          voiceId: `voice_${voice.id}`,
          status: 'ready',
        });
      }
      fault = { on: 'DELETE /v1/voices/:id', kind };
      const answer = await api('delete', `/voices/${voice.id}`).expect(200);
      expect(answer.body.state).toBe('deletion_failed');
      const row = await stored('voice_profiles', voice.id);
      expect(row.state).toBe('deletion_failed');
      expect(row.revoked_at).not.toBeNull();
      fault = null;
      const cleanup = await ctx.app
        .get(VoicesService)
        .processPendingDeletions();
      expect(cleanup).toMatchObject({ deleted: 1, remaining: 0 });
      expect((await stored('voice_profiles', voice.id)).state).toBe('deleted');
    },
  );
});
