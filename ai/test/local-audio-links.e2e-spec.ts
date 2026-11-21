import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { toneWav } from '../src/audio/wav.js';

const KEY = 'e2e-only-service-key-0001';

/**
 * The service used on its own, without the backend: an http address and
 * ALLOW_LOCAL_AUDIO_LINKS=true. Stories are made and the links open here,
 * although the backend would refuse them.
 */
describe('Story jobs with local audio links allowed (e2e)', () => {
  let app: NestExpressApplication;
  let directory: string;

  const api = (method: 'get' | 'post', path: string) =>
    request(app.getHttpServer())
      [method](`/v1/${path}`)
      .set('Authorization', `Bearer ${KEY}`);

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-e2e-local-links-'));
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(directory, 'audio');
    process.env.AUDIO_PUBLIC_BASE_URL = 'http://localhost:4000/v1';
    process.env.ALLOW_LOCAL_AUDIO_LINKS = 'true';
    process.env.VOICE_SAMPLE_MIN_SECONDS = '1';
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
    rmSync(directory, { recursive: true, force: true });
  });

  it('says so in the status, and still names the problem', async () => {
    const response = await api('get', 'status').expect(200);
    const { audioLinks } = response.body as {
      audioLinks: { host: string; storyJobs: string; problem: string | null };
    };
    expect(audioLinks.host).toBe('localhost');
    expect(audioLinks.storyJobs).toBe('accepted');
    expect(audioLinks.problem).toContain('not https');
  });

  it('makes the story and serves it from the local link', async () => {
    const voice = await api('post', 'voices')
      .send({
        familyId: 'family-1',
        sampleMediaId: 'media-1',
        idempotencyKey: 'voice-1',
        sampleBase64: toneWav(1500, 220).toString('base64'),
        sampleContentType: 'audio/wav',
      })
      .expect(200);
    const created = await api('post', 'story-jobs')
      .send({
        familyId: 'family-1',
        storyId: 'story-1',
        idempotencyKey: 'job-1',
        sentences: [
          {
            sentenceId: 's1',
            text: '호랑이가 나타났어요.',
            voiceId: (voice.body as { voiceId: string }).voiceId,
          },
        ],
      })
      .expect(200);
    const body = created.body as {
      status: string;
      sentences: Array<{ audioUrl: string }>;
    };
    expect(body.status).toBe('completed');
    const link = new URL(body.sentences[0].audioUrl);
    expect(link.origin).toBe('http://localhost:4000');
    await request(app.getHttpServer())
      .get(`${link.pathname}${link.search}`)
      .expect(200)
      .expect('Content-Type', /audio\/wav/);
  });
});
