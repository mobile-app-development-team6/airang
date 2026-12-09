import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { ModulesContainer } from '@nestjs/core';
import { RequestMethod } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants.js';
import { createApiContext } from './support/api-context.mjs';
import { HttpAiAdapter } from '../dist/ai/http-ai.adapter.js';
import { seedCatalog } from '../dist/content/catalog-seed.js';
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
describe('TCP API and HTTP adapter against an explicit local partner fixture', () => {
  let ctx, server, base, user, family, child, voice, job;
  const calls = [];
  let fixtureStatus = 'queued';
  const voices = new Map(),
    jobs = new Map();
  const story = '20000000-0000-4000-8000-000000000001';
  const api = async (method, path, body, token = user?.token) => {
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body instanceof FormData
          ? {}
          : { 'content-type': 'application/json' }),
      },
      ...(body === undefined
        ? {}
        : { body: body instanceof FormData ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  beforeAll(async () => {
    server = createServer(async (req, res) => {
      try {
        if (req.headers.authorization !== 'Bearer fixture-only-key') {
          res.writeHead(401).end();
          return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const text = Buffer.concat(chunks).toString();
        const body = text ? JSON.parse(text) : null;
        const path = req.url;
        calls.push({
          method: req.method,
          path,
          key: req.headers['idempotency-key'],
          body,
        });
        let result;
        if (path === '/v1/voices' && req.method === 'POST') {
          const id = `voice_${body.idempotencyKey}`;
          voices.set(id, { voiceId: id, status: 'ready' });
          result = voices.get(id);
        } else if (path.startsWith('/v1/voices/')) {
          const id = path.split('/').at(-1);
          if (req.method === 'DELETE')
            voices.set(id, { voiceId: id, status: 'deleted' });
          result = voices.get(id);
        } else if (path === '/v1/story-jobs' && req.method === 'POST') {
          const id = `job_${body.idempotencyKey}`;
          jobs.set(id, {
            jobId: id,
            status: 'queued',
            sentences: body.sentences.map((s) => ({
              sentenceId: s.sentenceId,
              status: 'pending',
            })),
          });
          result = jobs.get(id);
        } else if (path.startsWith('/v1/story-jobs/')) {
          result = structuredClone(jobs.get(path.split('/').at(-1)));
          if (fixtureStatus === 'completed') {
            result.status = 'completed';
            result.sentences = result.sentences.map((s) => ({
              ...s,
              status: 'completed',
              audioUrl: `https://audio.fixture.invalid/${result.jobId}/${s.sentenceId}.wav`,
              expiresAt: new Date(Date.now() + 60000).toISOString(),
            }));
          }
        } else if (path.startsWith('/v1/voice-registrations/'))
          result = { requestId: path.split('/').at(-1), status: 'cancelled' };
        if (!result) {
          res.writeHead(404).end();
          return;
        }
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify(result));
      } catch {
        res.writeHead(500).end();
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const adapter = new HttpAiAdapter({
      baseUrl: `http://127.0.0.1:${server.address().port}/v1/`,
      apiKey: 'fixture-only-key',
      audioHosts: ['audio.fixture.invalid'],
      allowLocalHttp: true,
      retries: 0,
    });
    ctx = await createApiContext('network', {
      aiMode: 'http',
      aiAdapter: adapter,
    });
    await seedCatalog(ctx.source);
    // The shared context already listens on a loopback port.
    base = `http://127.0.0.1:${ctx.http.address().port}`;
    user = await ctx.user('android-contract');
  });
  afterAll(async () => {
    await ctx?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
  });
  it('serves the same strict production bootstrap and Swagger for every real controller route', async () => {
    const schema = await (await fetch(`${base}/api/docs-json`)).json();
    const documented = new Set(
      Object.entries(schema.paths).flatMap(([path, methods]) =>
        Object.keys(methods)
          .filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
          .map((m) => `${m.toUpperCase()} ${path}`),
      ),
    );
    const actual = new Set();
    for (const module of ctx.app.get(ModulesContainer).values())
      for (const controller of module.controllers.values()) {
        const type = controller.metatype;
        if (!type?.prototype) continue;
        const prefix = Reflect.getMetadata(PATH_METADATA, type) ?? '';
        for (const name of Object.getOwnPropertyNames(type.prototype)) {
          const handler = type.prototype[name];
          const method =
            typeof handler === 'function'
              ? Reflect.getMetadata(METHOD_METADATA, handler)
              : undefined;
          if (method === undefined) continue;
          const path = Reflect.getMetadata(PATH_METADATA, handler) ?? '';
          const full = `/api/v1/${prefix}/${path}`
            .replace(/\/+/g, '/')
            .replace(/\/$/, '')
            .replace(/:([A-Za-z0-9_]+)/g, '{$1}');
          actual.add(`${RequestMethod[method]} ${full}`);
        }
      }
    expect(documented).toEqual(actual);
    expect(schema.components.securitySchemes.bearer).toBeDefined();
    console.log(`OpenAPI/controller routes verified: ${actual.size}`);
    if (process.env.WRITE_API_INVENTORY === 'true')
      await writeFile(
        new URL('../docs/api-inventory.json', import.meta.url),
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            routeCount: actual.size,
            routes: [...actual].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
          },
          null,
          2,
        ) + '\n',
      );
    expect((await api('get', '/users/me', undefined, 'bad-token')).status).toBe(
      401,
    );
    expect(
      (
        await api('post', '/families', {
          name: 'Family',
          idempotencyKey: randomUUID(),
          role: 'owner',
        })
      ).status,
    ).toBe(400);
  });
  it('runs Android-shaped family, child, recommendation and activity requests over TCP', async () => {
    let result = await api('post', '/families', {
      name: 'Contract family',
      idempotencyKey: randomUUID(),
    });
    expect(result.status).toBe(201);
    family = result.body;
    result = await api('post', `/families/${family.id}/children`, {
      nickname: 'Private child',
      birthDate: '2022-03-04',
      idempotencyKey: randomUUID(),
    });
    expect(result.status).toBe(201);
    child = result.body;
    result = await api('post', `/families/${family.id}/play-recommendations`, {
      childId: child.id,
      minutes: 10,
      mood: '보통',
      space: '실내',
      materials: [],
      idempotencyKey: randomUUID(),
    });
    expect(result.status).toBe(201);
    expect(result.body.items.length).toBeGreaterThan(0);
    const play = result.body.items[0];
    result = await api('post', `/families/${family.id}/activities`, {
      kind: 'play',
      childId: child.id,
      contentId: play.id,
      durationSeconds: 62,
      reaction: '즐거워요',
      idempotencyKey: randomUUID(),
    });
    expect(result.status).toBe(201);
    expect(result.body.durationSeconds).toBe(62);
    expect(
      (await api('get', `/families/${family.id}/weekly-report`)).status,
    ).toBe(200);
  });
  it('transports real WAV bytes through HTTP and polls the fixture without claiming a real AI service', async () => {
    const form = new FormData();
    form.set('purpose', 'voice');
    form.set('idempotencyKey', randomUUID());
    form.set('file', new Blob([wav()], { type: 'audio/wav' }), 'voice.wav');
    const uploaded = await api('post', `/families/${family.id}/media`, form);
    expect(uploaded.status).toBe(201);
    const registered = await api('post', `/families/${family.id}/voices`, {
      sampleMediaId: uploaded.body.id,
      consent: true,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    });
    expect(registered.status).toBe(202);
    voice = registered.body;
    expect(
      Buffer.from(
        calls.find((c) => c.path === '/v1/voices').body.sampleBase64,
        'base64',
      ),
    ).toEqual(wav());
    expect(
      (
        await api('put', `/families/${family.id}/stories/${story}/casting`, {
          version: 0,
          assignments: ['narrator', 'bear', 'rabbit'].map((roleId) => ({
            roleId,
            memberId: user.id,
          })),
        })
      ).status,
    ).toBe(200);
    const result = await api(
      'post',
      `/families/${family.id}/stories/${story}/jobs`,
      { idempotencyKey: randomUUID() },
    );
    expect(result.status).toBe(202);
    job = result.body;
    expect(job.state).toBe('queued');
    fixtureStatus = 'completed';
    const polled = await api('get', `/story-jobs/${job.id}`);
    expect(polled.status).toBe(200);
    expect(polled.body.state).toBe('completed');
    expect(polled.body.sentences).toHaveLength(4);
    expect(polled.body.sentences[0].expiresAt).toBeDefined();
    expect(
      calls.filter((c) => c.path === '/v1/story-jobs' && c.method === 'POST'),
    ).toHaveLength(1);
    expect((await api('delete', `/voices/${voice.id}`)).status).toBe(200);
    expect((await api('get', `/story-jobs/${job.id}`)).body.state).toBe(
      'invalidated',
    );
    const erased = await api('delete', '/users/me', {
      password: 'test-password-only-123',
      confirm: true,
    });
    expect(erased.status).toBe(202);
    expect(erased.body.state).toBe('completed');
    expect((await api('get', '/users/me')).status).toBe(401);
  });
});
