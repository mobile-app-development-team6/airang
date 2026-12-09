import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { MockStoryWriter } from '../src/short-stories/mock-story-writer.js';

const KEY = 'e2e-only-service-key-0001';

interface StoryBody {
  sentences: string[];
  source: string;
  model?: string;
  templateId?: string;
  reason?: string;
}

describe('Short story routes (e2e)', () => {
  let app: NestExpressApplication;
  let directory: string;
  let writer: MockStoryWriter;

  const api = (method: 'get' | 'post' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](`/v1/${path}`)
      .set('Authorization', `Bearer ${KEY}`);

  const record = (key: string, overrides: Record<string, unknown> = {}) => ({
    familyId: 'family-1',
    idempotencyKey: key,
    childName: '지우',
    ageMonths: 42,
    playTitle: '종이컵 탑 쌓기',
    category: '마음',
    reaction: '즐거워요',
    memo: '탑이 무너져도 깔깔 웃었어요',
    ...overrides,
  });

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-e2e-stories-'));
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.STORY_WRITER = 'mock';
    process.env.STORY_WRITER_TIMEOUT_MS = '150';
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(directory, 'audio');
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/configure-app.js');
    const { STORY_WRITER } =
      await import('../src/short-stories/story-writer.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    writer = app.get<MockStoryWriter>(STORY_WRITER);
  });

  afterAll(async () => {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('needs the service key', async () => {
    const server = request(app.getHttpServer());
    await server.post('/v1/short-stories').send(record('no-key')).expect(401);
    await server
      .delete('/v1/short-stories/no-key')
      .send({ familyId: 'family-1' })
      .expect(401);
    expect(writer.callCount()).toBe(0);
  });

  it('reports the writer in use', async () => {
    const response = await api('get', 'status').expect(200);
    expect(response.body).toMatchObject({ storyWriter: 'mock' });
  });

  it('answers with three sentences from the writer', async () => {
    const response = await api('post', 'short-stories')
      .set('Idempotency-Key', 'activity-1')
      .send(record('activity-1'))
      .expect(200);
    expect(response.body).toEqual({
      sentences: [
        '지우는 오늘 신나는 놀이 시간을 보냈어요.',
        '웃음소리가 방 안에 가득했어요.',
        '내일 또 같이 놀아요.',
      ],
      source: 'llm',
      model: 'mock-story-v1',
    });
  });

  it('repeats the stored story without calling the writer again', async () => {
    const before = writer.callCount();
    const first = await api('post', 'short-stories')
      .send(record('activity-2'))
      .expect(200);
    const second = await api('post', 'short-stories')
      .send(record('activity-2'))
      .expect(200);
    expect(second.body).toEqual(first.body);
    expect(writer.callCount()).toBe(before + 1);
  });

  it('answers 409 when the key is used for a different record', async () => {
    await api('post', 'short-stories').send(record('activity-3')).expect(200);
    const changed = await api('post', 'short-stories')
      .send(record('activity-3', { reaction: '아쉬워요' }))
      .expect(409);
    expect(changed.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('answers with the template when the writer fails', async () => {
    writer.failNext('UNAVAILABLE');
    const response = await api('post', 'short-stories')
      .send(record('activity-4', { childName: '지훈', category: '만들기' }))
      .expect(200);
    expect(response.body).toEqual({
      sentences: [
        '지훈은 오늘 종이컵 탑 쌓기 놀이를 했어요.',
        '작은 손으로 멋진 것을 만들었어요.',
        '내일은 또 무엇을 만들까요?',
      ],
      source: 'template',
      templateId: 'good-making',
      reason: 'WRITER_FAILED',
    });
  });

  it('answers with the template within the time limit when the writer is slow', async () => {
    writer.delayNext(10_000);
    const startedAt = Date.now();
    const response = await api('post', 'short-stories')
      .send(record('activity-5', { reaction: '아쉬워요', category: null }))
      .expect(200);
    expect(Date.now() - startedAt).toBeLessThan(2000);
    const body = response.body as StoryBody;
    expect(body).toMatchObject({
      source: 'template',
      templateId: 'bad-common',
      reason: 'TIMEOUT',
    });
    expect(body.sentences).toHaveLength(3);
    expect(body.sentences[2]).toContain('내일');
  });

  it('answers with the template when the writer returns something unusable', async () => {
    writer.replyNext('Sure! Here is your story: http://example.test');
    const response = await api('post', 'short-stories')
      .send(record('activity-6'))
      .expect(200);
    expect(response.body).toMatchObject({
      source: 'template',
      reason: 'INVALID_OUTPUT',
    });
  });

  it('rejects bad requests with 400 and does not call the writer', async () => {
    const before = writer.callCount();
    const cases: unknown[] = [
      record('bad-1', { childName: '' }),
      record('bad-2', { reaction: '좋아요' }),
      record('bad-3', { ageMonths: '42' }),
      record('bad-4', { memo: '가'.repeat(201) }),
      record('bad key'),
      'not json object',
    ];
    for (const payload of cases) {
      const response = await api('post', 'short-stories')
        .send(payload as object)
        .expect(400);
      expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
    }
    await api('post', 'short-stories')
      .set('Idempotency-Key', 'another-key')
      .send(record('bad-5'))
      .expect(400);
    expect(writer.callCount()).toBe(before);
  });

  it('deletes a story, after which it is written again', async () => {
    await api('post', 'short-stories').send(record('activity-7')).expect(200);
    const before = writer.callCount();

    const deleted = await api('delete', 'short-stories/activity-7')
      .send({ familyId: 'family-1' })
      .expect(200);
    expect(deleted.body).toEqual({
      requestKey: 'activity-7',
      status: 'deleted',
    });
    // Deleting again, or deleting what never existed, is not an error.
    await api('delete', 'short-stories/activity-7')
      .send({ familyId: 'family-1' })
      .expect(200);

    await api('post', 'short-stories').send(record('activity-7')).expect(200);
    expect(writer.callCount()).toBe(before + 1);
  });

  it('rejects a delete without a family', async () => {
    const response = await api('delete', 'short-stories/activity-1').expect(
      400,
    );
    expect(response.body).toMatchObject({ code: 'INVALID_REQUEST' });
  });
});
