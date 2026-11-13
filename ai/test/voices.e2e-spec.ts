import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { toneWav } from '../src/audio/wav.js';

const KEY = 'e2e-only-service-key-0001';

describe('Voice routes (e2e)', () => {
  let app: NestExpressApplication;

  const api = (method: 'get' | 'post' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](`/v1/${path}`)
      .set('Authorization', `Bearer ${KEY}`);

  const body = (key: string, overrides: Record<string, unknown> = {}) => ({
    familyId: 'family-1',
    sampleMediaId: 'media-1',
    idempotencyKey: key,
    sampleBase64: toneWav(1500, 200).toString('base64'),
    sampleContentType: 'audio/wav',
    ...overrides,
  });

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(tmpdir(), `airang-ai-e2e-${process.pid}`);
    process.env.VOICE_SAMPLE_MIN_SECONDS = '1';
    process.env.VOICE_SAMPLE_MAX_SECONDS = '120';
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/configure-app.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    rmSync(process.env.AI_AUDIO_DIR as string, {
      recursive: true,
      force: true,
    });
  });

  it('needs the service key on every voice route', async () => {
    const server = request(app.getHttpServer());
    await server.post('/v1/voices').send(body('no-key')).expect(401);
    await server.get('/v1/voices/v_any').expect(401);
    await server.delete('/v1/voices/v_any').expect(401);
    await server.delete('/v1/voice-registrations/any').expect(401);
  });

  it('registers, reads, and deletes a voice', async () => {
    const created = await api('post', 'voices')
      .set('Idempotency-Key', 'flow-1')
      .send(body('flow-1'))
      .expect(200);
    expect(created.body).toEqual({
      voiceId: expect.stringMatching(/^v_[0-9a-f]{32}$/),
      status: 'ready',
    });
    const { voiceId } = created.body as { voiceId: string };

    await api('get', `voices/${voiceId}`)
      .expect(200)
      .expect({ voiceId, status: 'ready' });
    await api('delete', `voices/${voiceId}`)
      .expect(200)
      .expect({ voiceId, status: 'deleted' });
    await api('get', `voices/${voiceId}`)
      .expect(200)
      .expect({ voiceId, status: 'deleted' });
    await api('delete', `voices/${voiceId}`)
      .expect(200)
      .expect({ voiceId, status: 'deleted' });
  });

  it('returns the same voice for a repeated request and 409 for a changed one', async () => {
    const first = await api('post', 'voices')
      .send(body('repeat-1'))
      .expect(200);
    const second = await api('post', 'voices')
      .send(body('repeat-1'))
      .expect(200);
    expect(second.body).toEqual(first.body);

    const changed = body('repeat-1', {
      sampleBase64: toneWav(1500, 300).toString('base64'),
    });
    await api('post', 'voices').send(changed).expect(409).expect({
      statusCode: 409,
      code: 'IDEMPOTENCY_KEY_REUSED',
      message: 'This request key was used with a different request',
    });
  });

  it('rejects bad requests with 400 and a reason', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [body('bad-1', { familyId: 'family 1' }), 'INVALID_REQUEST'],
      [body('bad-2', { sampleContentType: 'audio/mpeg' }), 'INVALID_REQUEST'],
      [body('bad-3', { sampleBase64: 'not base64!' }), 'INVALID_REQUEST'],
      [
        body('bad-4', { sampleBase64: Buffer.alloc(64, 7).toString('base64') }),
        'INVALID_SAMPLE',
      ],
      [
        body('bad-5', { sampleBase64: toneWav(500, 200).toString('base64') }),
        'SAMPLE_TOO_SHORT',
      ],
    ];
    for (const [payload, code] of cases) {
      const response = await api('post', 'voices').send(payload).expect(400);
      expect(response.body).toMatchObject({ statusCode: 400, code });
    }
    await api('post', 'voices')
      .set('Idempotency-Key', 'another-key')
      .send(body('bad-6'))
      .expect(400);
  });

  it('answers malformed JSON in the common error shape', async () => {
    const response = await api('post', 'voices')
      .set('Content-Type', 'application/json')
      .send('{"familyId":')
      .expect(400);
    expect(response.body).toMatchObject({
      statusCode: 400,
      code: 'INVALID_REQUEST',
    });
  });

  it('accepts a one-minute sample, well past the default body limit', async () => {
    const sample = toneWav(60_000, 200);
    expect(sample.length).toBeGreaterThan(1_900_000);
    const response = await api('post', 'voices')
      .send(body('large-1', { sampleBase64: sample.toString('base64') }))
      .expect(200);
    expect(response.body).toMatchObject({ status: 'ready' });
  });

  it('answers 413 for a body over the limit', async () => {
    const response = await api('post', 'voices')
      .send(body('huge-1', { sampleBase64: 'A'.repeat(19 * 1024 * 1024) }))
      .expect(413);
    expect(response.body).toMatchObject({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('answers 404 for an unknown voice and 400 for a malformed id', async () => {
    await api('get', 'voices/v_missing').expect(404).expect({
      statusCode: 404,
      code: 'VOICE_NOT_FOUND',
      message: 'Voice not found',
    });
    await api('delete', 'voices/v_missing').expect(404);
    await api('get', 'voices/not.an.id').expect(400);
  });

  it('cancels by request key and then refuses that key', async () => {
    await api('delete', 'voice-registrations/cancel-1')
      .send({ familyId: 'family-1' })
      .expect(200)
      .expect({ requestId: 'cancel-1', status: 'cancelled' });
    const late = await api('post', 'voices').send(body('cancel-1')).expect(409);
    expect(late.body).toMatchObject({ code: 'REGISTRATION_CANCELLED' });

    await api('delete', 'voice-registrations/cancel-1').send({}).expect(400);
  });

  it('cancels a registration that did arrive', async () => {
    const created = await api('post', 'voices')
      .send(body('cancel-2'))
      .expect(200);
    const { voiceId } = created.body as { voiceId: string };
    await api('delete', 'voice-registrations/cancel-2')
      .send({ familyId: 'family-1' })
      .expect(200);
    await api('get', `voices/${voiceId}`)
      .expect(200)
      .expect({ voiceId, status: 'deleted' });
  });
});
