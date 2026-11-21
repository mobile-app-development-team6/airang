import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { readWavInfo, toneWav } from '../src/audio/wav.js';

const KEY = 'e2e-only-service-key-0001';

interface JobBody {
  jobId: string;
  status: string;
  sentences: Array<{
    sentenceId: string;
    status: string;
    audioUrl?: string;
    expiresAt?: string;
    durationMs?: number;
    errorCode?: string;
  }>;
}

describe('Story job routes (e2e)', () => {
  let app: NestExpressApplication;
  let directory: string;
  let mom: string;
  let dad: string;

  const api = (method: 'get' | 'post' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](`/v1/${path}`)
      .set('Authorization', `Bearer ${KEY}`);

  const registerVoice = async (key: string, pitch: number) => {
    const response = await api('post', 'voices')
      .send({
        familyId: 'family-1',
        sampleMediaId: `media-${key}`,
        idempotencyKey: key,
        sampleBase64: toneWav(1500, pitch).toString('base64'),
        sampleContentType: 'audio/wav',
      })
      .expect(200);
    return (response.body as { voiceId: string }).voiceId;
  };

  const story = (tiger: string) => [
    { sentenceId: 's1', text: '호랑이가 나타났어요.', voiceId: mom },
    { sentenceId: 's2', text: '떡 하나 주면 안 잡아먹지!', voiceId: tiger },
    { sentenceId: 's3', text: '어머니는 떡을 주었어요.', voiceId: mom },
  ];

  const job = (key: string, sentences: unknown, storyId = 'haedal') => ({
    familyId: 'family-1',
    storyId,
    idempotencyKey: key,
    sentences,
  });

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-e2e-jobs-'));
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(directory, 'audio');
    process.env.AUDIO_PUBLIC_BASE_URL = 'https://audio.example.test/v1';
    process.env.VOICE_SAMPLE_MIN_SECONDS = '1';
    process.env.TTS_RETRY_BASE_MS = '0';
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/configure-app.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    mom = await registerVoice('voice-mom', 200);
    dad = await registerVoice('voice-dad', 300);
  });

  afterAll(async () => {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('needs the service key', async () => {
    const server = request(app.getHttpServer());
    await server
      .post('/v1/story-jobs')
      .send(job('no-key', story(dad)))
      .expect(401);
    await server.get('/v1/story-jobs/j_any').expect(401);
  });

  it('says in the status that story jobs are accepted, and which host the links carry', async () => {
    const response = await api('get', 'status').expect(200);
    expect((response.body as { audioLinks: unknown }).audioLinks).toEqual({
      host: 'audio.example.test',
      storyJobs: 'accepted',
      problem: null,
    });
  });

  it('creates a job, reports every sentence, and serves the audio by link', async () => {
    const created = await api('post', 'story-jobs')
      .set('Idempotency-Key', 'job-1')
      .send(job('job-1', story(dad)))
      .expect(200);
    const body = created.body as JobBody;
    expect(body.jobId).toMatch(/^j_[0-9a-f]{32}$/);
    expect(body.status).toBe('completed');
    expect(body.sentences.map((s) => [s.sentenceId, s.status])).toEqual([
      ['s1', 'completed'],
      ['s2', 'completed'],
      ['s3', 'completed'],
    ]);

    const read = await api('get', `story-jobs/${body.jobId}`).expect(200);
    expect((read.body as JobBody).status).toBe('completed');

    // What the app does next: fetch the link with no service key.
    const first = body.sentences[0];
    const url = new URL(first.audioUrl ?? '');
    expect(url.origin).toBe('https://audio.example.test');
    expect(Date.parse(first.expiresAt ?? '')).toBeGreaterThan(Date.now());
    const audio = await request(app.getHttpServer())
      .get(url.pathname + url.search)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(readWavInfo(audio.body as Buffer).durationMs).toBe(first.durationMs);
  });

  it('returns the same job for a repeated request and 409 for a changed one', async () => {
    const first = await api('post', 'story-jobs')
      .send(job('job-2', story(dad)))
      .expect(200);
    const second = await api('post', 'story-jobs')
      .send(job('job-2', story(dad)))
      .expect(200);
    expect((second.body as JobBody).jobId).toBe((first.body as JobBody).jobId);

    const changed = await api('post', 'story-jobs')
      .send(job('job-2', story(mom)))
      .expect(409);
    expect(changed.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('reports a sentence whose voice is unknown as failed and still does the rest', async () => {
    const response = await api('post', 'story-jobs')
      .send(job('job-3', story('v_nobody')))
      .expect(200);
    const body = response.body as JobBody;
    expect(body.status).toBe('partial');
    expect(body.sentences[1]).toEqual({
      sentenceId: 's2',
      status: 'failed',
      errorCode: 'VOICE_NOT_READY',
    });
    expect(body.sentences[0].status).toBe('completed');
  });

  it('rejects bad requests with 400', async () => {
    const cases: unknown[] = [
      job('bad-1', []),
      job('bad-2', [{ sentenceId: 's1', text: '', voiceId: mom }]),
      job('bad-3', [
        { sentenceId: 's1', text: '안녕.', voiceId: mom },
        { sentenceId: 's1', text: '또 안녕.', voiceId: mom },
      ]),
      { ...job('bad-4', story(dad)), storyId: 'not a story' },
      'not json object',
    ];
    for (const payload of cases) {
      const response = await api('post', 'story-jobs')
        .send(payload as object)
        .expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
    }
    await api('post', 'story-jobs')
      .set('Idempotency-Key', 'another-key')
      .send(job('bad-5', story(dad)))
      .expect(400);
  });

  it('answers 404 for an unknown job and 400 for a malformed id', async () => {
    const missing = await api('get', 'story-jobs/j_missing').expect(404);
    expect(missing.body).toEqual({
      statusCode: 404,
      code: 'JOB_NOT_FOUND',
      message: 'Story job not found',
    });
    await api('get', 'story-jobs/not.an.id').expect(400);
  });

  it('withdraws the audio of a deleted voice from an existing job', async () => {
    const voiceId = await registerVoice('voice-grandma', 250);
    const created = await api('post', 'story-jobs')
      .send(job('job-4', story(voiceId), 'tortoise'))
      .expect(200);
    const before = created.body as JobBody;
    const link = new URL(before.sentences[1].audioUrl ?? '');
    await request(app.getHttpServer())
      .get(link.pathname + link.search)
      .expect(200);

    await api('delete', `voices/${voiceId}`).expect(200);

    await request(app.getHttpServer())
      .get(link.pathname + link.search)
      .expect(404);
    const after = (await api('get', `story-jobs/${before.jobId}`).expect(200))
      .body as JobBody;
    expect(after.status).toBe('partial');
    expect(after.sentences[1]).toEqual({
      sentenceId: 's2',
      status: 'failed',
      errorCode: 'AUDIO_REMOVED',
    });
    expect(after.sentences[0].status).toBe('completed');
  });
});
