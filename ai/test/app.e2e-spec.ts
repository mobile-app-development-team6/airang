import { readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const KEY = 'e2e-only-service-key-0001';

describe('AI service (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    // AppModule reads the environment when it is imported.
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(tmpdir(), `airang-ai-e2e-${process.pid}`);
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

  it('GET /v1/health answers without a key', async () => {
    await request(app.getHttpServer())
      .get('/v1/health')
      .expect(200)
      // simulated: the voices of this app are the mock's tones.
      .expect({ status: 'ok', service: 'airang-ai', simulated: true });
  });

  it('GET /v1/status needs a key', async () => {
    await request(app.getHttpServer()).get('/v1/status').expect(401).expect({
      statusCode: 401,
      code: 'AUTH_REQUIRED',
      message: 'Service key required',
    });
  });

  it('GET /v1/status rejects a wrong key without echoing it', async () => {
    const wrong = 'e2e-only-service-key-9999';
    const response = await request(app.getHttpServer())
      .get('/v1/status')
      .set('Authorization', `Bearer ${wrong}`)
      .expect(401);
    expect(response.body).toEqual({
      statusCode: 401,
      code: 'AUTH_FAILED',
      message: 'Invalid service key',
    });
    expect(response.text).not.toContain(wrong);
    expect(response.text).not.toContain(KEY);
  });

  it('GET /v1/status accepts the configured key', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/status')
      .set('Authorization', `Bearer ${KEY}`)
      .expect(200);
    expect(response.body).toMatchObject({
      service: 'airang-ai',
      contractVersion: 'v1',
      voiceProvider: 'mock',
      simulated: true,
      storyWriter: 'disabled',
    });
  });

  // This app runs on the default address, http://localhost:4000/v1.
  it('GET /v1/status says story jobs are refused and which setting to change', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/status')
      .set('Authorization', `Bearer ${KEY}`)
      .expect(200);
    const { audioLinks } = response.body as {
      audioLinks: { host: string; storyJobs: string; problem: string };
    };
    expect(audioLinks.host).toBe('localhost');
    expect(audioLinks.storyJobs).toBe('refused');
    expect(audioLinks.problem).toContain(
      'AUDIO_PUBLIC_BASE_URL is http://localhost:4000',
    );
  });

  it('POST /v1/story-jobs is refused before any sentence is made', async () => {
    const response = await request(app.getHttpServer())
      .post('/v1/story-jobs')
      .set('Authorization', `Bearer ${KEY}`)
      .send({
        familyId: 'family-1',
        storyId: 'story-1',
        idempotencyKey: 'job-1',
        sentences: [
          { sentenceId: 's1', text: '호랑이가 나타났어요.', voiceId: 'v_any' },
        ],
      })
      .expect(503);
    const body = response.body as { code: string; message: string };
    expect(body.code).toBe('AUDIO_ADDRESS_NOT_USABLE');
    // The operator reads what to fix in the answer itself.
    expect(body.message).toContain('No sentence was made');
    expect(body.message).toContain('AUDIO_PUBLIC_BASE_URL');
    expect(body.message).toContain('AI_AUDIO_HOSTS');
    // Nothing was written to the audio folder.
    expect(readdirSync(process.env.AI_AUDIO_DIR as string)).toEqual([]);
  });

  it('answers an unknown route in the common error shape', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/nope')
      .set('Authorization', `Bearer ${KEY}`)
      .expect(404);
    expect(response.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });

  it('does not serve routes outside the /v1 prefix', async () => {
    await request(app.getHttpServer()).get('/health').expect(404);
  });

  it('does not advertise the framework', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});

// The body parser runs before the guards. Without a check in front of it, a
// caller with no key had 18 MB read and parsed before it was turned away.
describe('AI service and a request body (e2e)', () => {
  let app: NestExpressApplication;
  const BROKEN = '{"familyId": "family-1", "sampleBase64": ';

  const post = (path: string) =>
    request(app.getHttpServer())
      .post(`/v1/${path}`)
      .set('Content-Type', 'application/json');

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(tmpdir(), `airang-ai-e2e-${process.pid}`);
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
  });

  it('asks for the key before it looks at the body', async () => {
    // Parsed first, this body answered 400 INVALID_REQUEST to anyone.
    await post('voices').send(BROKEN).expect(401).expect({
      statusCode: 401,
      code: 'AUTH_REQUIRED',
      message: 'Service key required',
    });
    await post('voices')
      .set('Authorization', 'Bearer e2e-only-service-key-9999')
      .send(BROKEN)
      .expect(401)
      .expect({
        statusCode: 401,
        code: 'AUTH_FAILED',
        message: 'Invalid service key',
      });
  });

  it('answers a large broken body without the key in the same way', async () => {
    // The client is still sending when the answer is ready; it must get the
    // answer all the same, not a closed connection.
    const large = `{"sampleBase64": "${'A'.repeat(4 * 1024 * 1024)}`;
    const response = await post('voices').send(large).expect(401);
    expect(response.body).toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('turns away a body on a route that is open without the key', async () => {
    await post('health').send(BROKEN).expect(401);
  });

  it('reads the body once the key is right', async () => {
    const response = await post('voices')
      .set('Authorization', `Bearer ${KEY}`)
      .send(BROKEN)
      .expect(400);
    expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('takes nothing but a voice sample above one megabyte', async () => {
    const story = JSON.stringify({ padding: 'A'.repeat(1024 * 1024) });
    const response = await post('story-jobs')
      .set('Authorization', `Bearer ${KEY}`)
      .send(story)
      .expect(413);
    expect(response.body).toEqual({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body is too large',
    });
    // The same size is read on the one route that carries a recording.
    const sample = await post('voices')
      .set('Authorization', `Bearer ${KEY}`)
      .send(story)
      .expect(400);
    expect(sample.body).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('does not unpack a compressed body', async () => {
    const response = await post('story-jobs')
      .set('Authorization', `Bearer ${KEY}`)
      .set('Content-Encoding', 'gzip')
      .send(gzipSync(Buffer.from('{}')))
      .expect(415);
    expect(response.body).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('leaves a request without a body to the guard, as before', async () => {
    await request(app.getHttpServer()).delete('/v1/voices/v_any').expect(401);
    await request(app.getHttpServer()).get('/v1/health').expect(200);
  });
});
