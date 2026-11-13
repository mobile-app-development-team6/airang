import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
      .expect({ status: 'ok', service: 'airang-ai' });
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
    await request(app.getHttpServer())
      .get('/v1/status')
      .set('Authorization', `Bearer ${KEY}`)
      .expect(200)
      .expect({
        service: 'airang-ai',
        contractVersion: 'v1',
        voiceProvider: 'mock',
        simulated: true,
        storyWriter: 'disabled',
      });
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
