import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const KEY = 'e2e-only-service-key-0001';
const VENDOR_KEY = 'e2e-only-openai-key-000001';
const MODEL = 'gpt-6.1-terra';
const TIMEOUT_MS = 300;

interface VendorCall {
  method: string;
  path: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

interface Planned {
  status?: number;
  body?: unknown;
  delayMs?: number;
}

interface StoryBody {
  sentences: string[];
  source: string;
  model?: string;
  templateId?: string;
  reason?: string;
}

/**
 * Stands in for api.openai.com on this machine. It answers POST /v1/responses
 * in the shape the OpenAI reference documents and keeps what it was sent. It
 * does not write: the story is the same three sentences with the child's name.
 */
class FakeOpenAi {
  readonly calls: VendorCall[] = [];
  /** Answers to give before the normal one, first in first out. */
  readonly planned: Planned[] = [];
  /** Requests whose caller hung up before the answer was sent. */
  abandoned = 0;
  private readonly server: Server;

  constructor() {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  stop(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
      string,
      unknown
    >;
    this.calls.push({
      method: req.method ?? '',
      path: req.url ?? '',
      authorization: req.headers.authorization,
      body,
    });
    const send = (status: number, answer: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer));
    };
    if (req.headers.authorization !== `Bearer ${VENDOR_KEY}`) {
      return send(401, {
        error: {
          message: 'vendor text',
          type: 'invalid_request_error',
          param: null,
          code: 'invalid_api_key',
        },
      });
    }

    const plan = this.planned.shift() ?? {};
    if (plan.delayMs) {
      const hungUp = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), plan.delayMs);
        res.once('close', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      if (hungUp) {
        this.abandoned += 1;
        return;
      }
    }
    if (plan.status || plan.body) return send(plan.status ?? 200, plan.body);

    const name = /^아이 이름: (.+)$/m.exec(String(body.input))?.[1] ?? '아이';
    return send(200, answer(storyFor(name)));
  }
}

const storyFor = (name: string) =>
  [
    `${name} 친구는 오늘 높은 탑을 쌓았어요.`,
    '탑이 와르르 무너져도 깔깔 웃었어요.',
    '내일 또 같이 쌓아 봐요.',
  ].join('\n');

/** A finished Responses API answer holding this text. */
const answer = (text: string, extra: Record<string, unknown> = {}) => ({
  id: 'resp_fake',
  object: 'response',
  status: 'completed',
  model: 'gpt-6-luna',
  output: [
    { type: 'reasoning', id: 'rs_fake', summary: [] },
    {
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text, annotations: [] }],
    },
  ],
  usage: { input_tokens: 300, output_tokens: 60, total_tokens: 360 },
  ...extra,
});
const refusal = (status: number, type: string, code: string) => ({
  status,
  body: { error: { message: 'vendor text', type, param: null, code } },
});

describe('Short stories written by OpenAI (e2e)', () => {
  let app: NestExpressApplication;
  let directory: string;
  let vendor: FakeOpenAi;

  const api = (method: 'get' | 'post', path: string) =>
    request(app.getHttpServer())
      [method](`/v1/${path}`)
      .set('Authorization', `Bearer ${KEY}`);

  const record = (key: string, overrides: Record<string, unknown> = {}) => ({
    familyId: 'family-openai-1',
    idempotencyKey: key,
    childName: '지우',
    ageMonths: 42,
    playTitle: '종이컵 탑 쌓기',
    category: '마음',
    reaction: '즐거워요',
    memo: '탑이 무너져도 깔깔 웃었어요',
    ...overrides,
  });
  const story = async (key: string, overrides = {}): Promise<StoryBody> => {
    const response = await api('post', 'short-stories')
      .send(record(key, overrides))
      .expect(200);
    return response.body as StoryBody;
  };

  beforeAll(async () => {
    vendor = new FakeOpenAi();
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-e2e-openai-'));
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.STORY_WRITER = 'openai';
    process.env.OPENAI_API_KEY = VENDOR_KEY;
    // Not the defaults, so that a setting the app drops would show.
    process.env.OPENAI_MODEL = MODEL;
    process.env.OPENAI_REASONING_EFFORT = 'low';
    process.env.OPENAI_BASE_URL = await vendor.start();
    process.env.STORY_WRITER_TIMEOUT_MS = String(TIMEOUT_MS);
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(directory, 'audio');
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
    await vendor.stop();
    rmSync(directory, { recursive: true, force: true });
  });

  it('says which writer is in use', async () => {
    const response = await api('get', 'status').expect(200);
    expect(response.body).toMatchObject({ storyWriter: 'openai' });
  });

  it('answers with the story the model wrote', async () => {
    const body = await story('activity-1');
    expect(body).toEqual({
      sentences: storyFor('지우').split('\n'),
      source: 'llm',
      model: MODEL,
    });
  });

  it('sends the rules and the record, and nothing that names the family', async () => {
    const before = vendor.calls.length;
    await story('activity-secret-2');
    expect(vendor.calls).toHaveLength(before + 1);
    const call = vendor.calls[before];
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/v1/responses');
    expect(call.authorization).toBe(`Bearer ${VENDOR_KEY}`);
    expect(Object.keys(call.body).sort()).toEqual([
      'input',
      'instructions',
      'max_output_tokens',
      'model',
      'reasoning',
      'store',
    ]);
    expect(call.body).toMatchObject({
      model: MODEL,
      reasoning: { effort: 'low' },
      store: false,
    });
    expect(call.body.input).toContain('아이 이름: 지우');
    expect(call.body.input).toContain(
      '부모의 한 줄: 탑이 무너져도 깔깔 웃었어요',
    );
    const sent = JSON.stringify(call.body);
    expect(sent).not.toContain('family-openai-1');
    expect(sent).not.toContain('activity-secret-2');
    expect(sent).not.toContain(KEY);
  });

  it('asks once for a record, however often the story is opened', async () => {
    const first = await story('activity-3');
    const before = vendor.calls.length;
    expect(await story('activity-3')).toEqual(first);
    expect(vendor.calls).toHaveLength(before);
  });

  it('uses the template when the model writes something else', async () => {
    vendor.planned.push({
      body: answer('Sure! Here is your story: http://example.test'),
    });
    expect(await story('activity-4')).toMatchObject({
      source: 'template',
      templateId: 'good-mind',
      reason: 'INVALID_OUTPUT',
    });
  });

  it.each([
    ['is busy', refusal(429, 'rate_limit_error', 'rate_limit_exceeded')],
    [
      'has no credit left',
      refusal(429, 'insufficient_quota', 'insufficient_quota'),
    ],
    [
      'does not take the key',
      refusal(401, 'invalid_request_error', 'invalid_api_key'),
    ],
    ['fails', refusal(500, 'server_error', 'server_error')],
    [
      'declines',
      {
        body: answer('', {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'refusal', refusal: 'vendor text' }],
            },
          ],
        }),
      },
    ],
    [
      'is cut short',
      {
        body: answer('지우는 오늘', {
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
        }),
      },
    ],
  ])(
    'uses the template, without asking again, when OpenAI %s',
    async (name, plan) => {
      const before = vendor.calls.length;
      vendor.planned.push(plan);
      const body = await story(`activity-failed-${name.replace(/ /g, '-')}`);
      expect(body).toMatchObject({
        source: 'template',
        reason: 'WRITER_FAILED',
      });
      expect(body.sentences).toHaveLength(3);
      expect(vendor.calls).toHaveLength(before + 1);
    },
  );

  it('stops waiting at the time limit and hangs up', async () => {
    vendor.planned.push({ delayMs: 5000 });
    const startedAt = Date.now();
    const body = await story('activity-slow');
    const took = Date.now() - startedAt;
    expect(body).toMatchObject({ source: 'template', reason: 'TIMEOUT' });
    expect(took).toBeGreaterThanOrEqual(TIMEOUT_MS - 20);
    expect(took).toBeLessThan(TIMEOUT_MS + 1500);
    // The request is not left running, and billed, after the screen moved on.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(vendor.abandoned).toBe(1);
  });

  it('keeps the template for a record even after OpenAI recovers', async () => {
    const before = vendor.calls.length;
    expect(await story('activity-slow')).toMatchObject({
      source: 'template',
      reason: 'TIMEOUT',
    });
    expect(vendor.calls).toHaveLength(before);
    expect(await story('activity-after')).toMatchObject({ source: 'llm' });
  });
});
