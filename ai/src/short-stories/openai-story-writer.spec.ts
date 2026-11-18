import { OpenAiStoryWriter, toWriterError } from './openai-story-writer.js';
import type { OpenAiOptions, OpenAiUsage } from './openai-story-writer.js';
import { buildPrompt } from './prompt.js';
import { readStory } from './story-output.js';
import { createStoryWriter } from './story-writer.module.js';
import { StoryWriterError } from './story-writer.js';
import type { StoryWriterErrorCode } from './story-writer.js';

const KEY = 'unit-test-only-openai-key-0001';
const STORY = [
  '지우는 오늘 종이컵으로 높은 탑을 쌓았어요.',
  '탑이 와르르 무너져도 깔깔 웃었어요.',
  '내일 또 같이 쌓아 봐요.',
].join('\n');

const prompt = buildPrompt({
  childName: '지우',
  ageMonths: 42,
  playTitle: '종이컵 탑 쌓기',
  category: '마음',
  reaction: '즐거워요',
  memo: '탑이 무너져도 깔깔 웃었어요',
});

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal | null | undefined;
}

type Answer = Response | Error | ((call: Call) => Promise<Response>);

/** A stand-in for fetch that answers in order and remembers what it was sent. */
function setup(answers: Answer[], options: Partial<OpenAiOptions> = {}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const usages: OpenAiUsage[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body),
      signal: init?.signal,
    };
    calls.push(call);
    const answer = answers.shift();
    if (!answer) throw new Error('no answer left');
    if (answer instanceof Error) throw answer;
    return answer instanceof Response ? answer : answer(call);
  }) as typeof fetch;
  const writer = new OpenAiStoryWriter({
    apiKey: KEY,
    fetchFn,
    log: (message) => logs.push(message),
    onUsage: (usage) => usages.push(usage),
    ...options,
  });
  return { writer, calls, logs, usages };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const message = (...content: unknown[]) => ({
  type: 'message',
  role: 'assistant',
  status: 'completed',
  content,
});
const text = (value: string) => ({
  type: 'output_text',
  text: value,
  annotations: [],
});
/** A finished answer in the shape the Responses API documents. */
const answered = (value = STORY, extra: Record<string, unknown> = {}) =>
  json(200, {
    id: 'resp_fake',
    object: 'response',
    status: 'completed',
    model: 'gpt-6-luna',
    output: [message(text(value))],
    usage: {
      input_tokens: 310,
      output_tokens: 58,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 368,
    },
    ...extra,
  });
const refused = (
  status: number,
  error: Record<string, unknown> = { message: 'vendor text' },
) => json(status, { error: { message: 'vendor text', ...error } });

const never = () => new AbortController().signal;

async function failureOf(task: Promise<unknown>): Promise<StoryWriterError> {
  try {
    await task;
  } catch (error) {
    expect(error).toBeInstanceOf(StoryWriterError);
    return error as StoryWriterError;
  }
  throw new Error('expected the writer to reject');
}
const codeOf = async (task: Promise<unknown>) => (await failureOf(task)).code;

describe('OpenAiStoryWriter', () => {
  it('is a real writer and names its model', () => {
    const { writer } = setup([]);
    expect(writer.name).toBe('openai');
    expect(writer.simulated).toBe(false);
    expect(writer.model).toBe('gpt-6-luna');
    expect(setup([], { modelId: 'gpt-6.1-terra' }).writer.model).toBe(
      'gpt-6.1-terra',
    );
  });

  it('is what the configuration builds for openai', () => {
    expect(createStoryWriter('openai', { apiKey: KEY })).toBeInstanceOf(
      OpenAiStoryWriter,
    );
    expect(() => createStoryWriter('openai')).toThrow(
      'OpenAI settings are missing',
    );
  });

  describe('the request', () => {
    it('asks the Responses API once, with the rules and the record apart', async () => {
      const { writer, calls } = setup([answered()]);
      const signal = never();
      await writer.write(prompt, signal);

      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.openai.com/v1/responses');
      expect(calls[0].method).toBe('POST');
      expect(calls[0].headers).toEqual({
        Authorization: `Bearer ${KEY}`,
        'Content-Type': 'application/json',
      });
      expect(JSON.parse(calls[0].body)).toEqual({
        model: 'gpt-6-luna',
        instructions: prompt.system,
        input: prompt.user,
        max_output_tokens: 1000,
        reasoning: { effort: 'none' },
        store: false,
      });
      expect(calls[0].signal).toBe(signal);
    });

    it('uses the model, effort, and address it was given', async () => {
      const { writer, calls } = setup([answered()], {
        modelId: 'gpt-6.2-sol',
        reasoningEffort: 'low',
        baseUrl: 'http://127.0.0.1:4020/',
      });
      await writer.write(prompt, never());
      expect(calls[0].url).toBe('http://127.0.0.1:4020/v1/responses');
      expect(JSON.parse(calls[0].body)).toMatchObject({
        model: 'gpt-6.2-sol',
        reasoning: { effort: 'low' },
      });
    });
  });

  describe('the answer', () => {
    it('is the text of the message, ready for the story check', async () => {
      const { writer, logs } = setup([answered()]);
      const raw = await writer.write(prompt, never());
      expect(raw).toBe(STORY);
      expect(readStory(raw, { name: '지우', title: '종이컵 탑 쌓기' })).toEqual(
        { ok: true, sentences: STORY.split('\n') },
      );
      expect(logs).toEqual([]);
    });

    it('skips the reasoning that comes before the message', async () => {
      const { writer } = setup([
        answered(STORY, {
          output: [
            { type: 'reasoning', id: 'rs_fake', summary: [] },
            message(text(STORY)),
          ],
        }),
      ]);
      expect(await writer.write(prompt, never())).toBe(STORY);
    });

    it('reads text only from a message', async () => {
      const { writer } = setup([
        answered(STORY, {
          output: [
            { type: 'reasoning', content: [text('생각 중이에요.')] },
            message(text(STORY)),
            { type: 'function_call', content: [text('도구를 불러요.')] },
          ],
        }),
      ]);
      expect(await writer.write(prompt, never())).toBe(STORY);
    });

    it('joins text that comes in parts and trims the ends', async () => {
      const [first, second, third] = STORY.split('\n');
      const { writer } = setup([
        answered('', {
          output: [
            message(text(`\n${first}`), text(second)),
            message(text(`${third}\n\n`)),
          ],
        }),
      ]);
      expect(await writer.write(prompt, never())).toBe(STORY);
    });

    it('reports what the request was billed for', async () => {
      const { writer, usages } = setup([
        answered(STORY, {
          usage: {
            input_tokens: 320,
            output_tokens: 190,
            output_tokens_details: { reasoning_tokens: 128 },
          },
        }),
        answered(STORY, { usage: undefined }),
      ]);
      await writer.write(prompt, never());
      await writer.write(prompt, never());
      expect(usages).toEqual([
        { inputTokens: 320, outputTokens: 190, reasoningTokens: 128 },
        { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
      ]);
    });

    it('is REFUSED when the model declines', async () => {
      const { writer, logs } = setup([
        answered('', {
          output: [message({ type: 'refusal', refusal: 'vendor text' })],
        }),
        answered(STORY, {
          status: 'incomplete',
          incomplete_details: { reason: 'content_filter' },
        }),
      ]);
      expect(await codeOf(writer.write(prompt, never()))).toBe('REFUSED');
      expect(await codeOf(writer.write(prompt, never()))).toBe('REFUSED');
      expect(logs).toEqual([
        'openai write failed: the model declined -> REFUSED',
        'openai write failed: the model declined -> REFUSED',
      ]);
    });

    it('is not used when it was cut short', async () => {
      const { writer, logs } = setup([
        answered(STORY.slice(0, 30), {
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
        }),
        answered(STORY, { status: 'failed' }),
        answered(STORY, { status: undefined }),
      ]);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        expect(await codeOf(writer.write(prompt, never()))).toBe('UNAVAILABLE');
      }
      expect(logs).toEqual([
        'openai write failed: answer is incomplete (max_output_tokens) -> UNAVAILABLE',
        'openai write failed: answer is failed -> UNAVAILABLE',
        'openai write failed: answer is unknown -> UNAVAILABLE',
      ]);
    });

    it.each([
      ['no output', { output: [] }],
      ['only reasoning', { output: [{ type: 'reasoning', summary: [] }] }],
      ['blank text', { output: [message(text('  \n '))] }],
      [
        'text that is not a string',
        { output: [message({ type: 'output_text', text: 7 })] },
      ],
      ['output that is not a list', { output: 'story' }],
    ])('is UNAVAILABLE with %s', async (_, extra) => {
      const { writer, logs } = setup([answered('', extra)]);
      expect(await codeOf(writer.write(prompt, never()))).toBe('UNAVAILABLE');
      expect(logs).toEqual([
        'openai write failed: answer has no text -> UNAVAILABLE',
      ]);
    });

    it.each([
      ['not JSON', new Response('<html>', { status: 200 })],
      ['null', json(200, null)],
      ['a list', json(200, [STORY])],
    ])('is UNAVAILABLE when the body is %s', async (_, response) => {
      const { writer } = setup([response]);
      expect(await codeOf(writer.write(prompt, never()))).toBe('UNAVAILABLE');
    });
  });

  describe('answers recorded from the real service', () => {
    // 2026-11-18, POST /v1/responses. Only the identifiers are kept.
    it.each<
      [string, number, Record<string, unknown>, StoryWriterErrorCode, string]
    >([
      [
        'a key that does not exist',
        401,
        { type: 'invalid_request_error', code: 'invalid_api_key', param: null },
        'AUTH_FAILED',
        'http 401 invalid_api_key',
      ],
      [
        'a model that does not exist',
        404,
        { type: 'invalid_request_error', code: 'model_not_found', param: null },
        'UNAVAILABLE',
        'http 404 model_not_found',
      ],
      [
        'an effort the model does not take',
        400,
        {
          type: 'invalid_request_error',
          code: 'unsupported_value',
          param: 'reasoning.effort',
        },
        'UNAVAILABLE',
        'http 400 unsupported_value (reasoning.effort)',
      ],
    ])('%s', async (_, status, error, code, logged) => {
      const { writer, logs } = setup([refused(status, error)]);
      expect(await codeOf(writer.write(prompt, never()))).toBe(code);
      expect(logs).toEqual([`openai write failed: ${logged} -> ${code}`]);
    });
  });

  describe('a refused request', () => {
    it.each<[number, Record<string, unknown>, StoryWriterErrorCode, string]>([
      [
        401,
        { type: 'invalid_request_error', code: 'invalid_api_key' },
        'AUTH_FAILED',
        'http 401 invalid_api_key',
      ],
      [
        403,
        {
          type: 'invalid_request_error',
          code: 'unsupported_country_region_territory',
        },
        'AUTH_FAILED',
        'http 403 unsupported_country_region_territory',
      ],
      [408, {}, 'TIMEOUT', 'http 408'],
      [
        429,
        { type: 'rate_limit_error', code: 'rate_limit_exceeded' },
        'RATE_LIMITED',
        'http 429 rate_limit_exceeded',
      ],
      [
        429,
        { type: 'rate_limit_error', code: 'slow_down' },
        'RATE_LIMITED',
        'http 429 slow_down',
      ],
      [
        429,
        { type: 'insufficient_quota', code: 'insufficient_quota' },
        'QUOTA_EXCEEDED',
        'http 429 insufficient_quota',
      ],
      [
        429,
        { type: 'insufficient_quota', code: 'credit_balance_exhausted' },
        'QUOTA_EXCEEDED',
        'http 429 credit_balance_exhausted',
      ],
      [
        429,
        { code: 'project_spend_limit_exceeded' },
        'QUOTA_EXCEEDED',
        'http 429 project_spend_limit_exceeded',
      ],
      [
        400,
        {
          type: 'invalid_request_error',
          code: null,
          param: 'reasoning.effort',
        },
        'UNAVAILABLE',
        'http 400 invalid_request_error (reasoning.effort)',
      ],
      [
        404,
        {
          type: 'invalid_request_error',
          code: 'model_not_found',
          param: 'model',
        },
        'UNAVAILABLE',
        'http 404 model_not_found (model)',
      ],
      [500, { type: 'server_error' }, 'UNAVAILABLE', 'http 500 server_error'],
      [
        503,
        { type: 'service_unavailable_error', code: 'server_is_overloaded' },
        'UNAVAILABLE',
        'http 503 server_is_overloaded',
      ],
    ])('with %i %j is %s', async (status, error, code, logged) => {
      const { writer, calls, logs } = setup([refused(status, error)]);
      const failure = await failureOf(writer.write(prompt, never()));
      expect(failure.code).toBe(code);
      expect(failure.message).toBe(code);
      expect(logs).toEqual([`openai write failed: ${logged} -> ${code}`]);
      // The caller has a template ready, so nothing is asked twice.
      expect(calls).toHaveLength(1);
    });

    it.each([
      ['plain text', new Response('Bad gateway', { status: 502 })],
      ['a string for error', json(502, { error: 'vendor text' })],
      ['no error at all', json(502, {})],
    ])(
      'is read by its status alone when the body is %s',
      async (_, response) => {
        const { writer, logs } = setup([response]);
        expect(await codeOf(writer.write(prompt, never()))).toBe('UNAVAILABLE');
        expect(logs).toEqual(['openai write failed: http 502 -> UNAVAILABLE']);
      },
    );

    it('keeps the words of the service out of the log', async () => {
      const { writer, logs } = setup([
        refused(400, {
          message: `Incorrect API key provided: ${KEY}`,
          type: 'the key is wrong',
          code: `sk ${KEY}`,
          param: '아이 이름: 지우',
        }),
      ]);
      await codeOf(writer.write(prompt, never()));
      expect(logs).toEqual(['openai write failed: http 400 -> UNAVAILABLE']);
    });
  });

  describe('a request without an answer', () => {
    it('is UNAVAILABLE when the connection fails', async () => {
      const { writer, logs } = setup([new TypeError('fetch failed')]);
      expect(await codeOf(writer.write(prompt, never()))).toBe('UNAVAILABLE');
      expect(logs).toEqual(['openai write failed: no answer -> UNAVAILABLE']);
    });

    it('is TIMEOUT when the caller gives up while it waits', async () => {
      const controller = new AbortController();
      const { writer, logs } = setup([
        (call) =>
          new Promise<Response>((_, reject) => {
            call.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ]);
      const pending = codeOf(writer.write(prompt, controller.signal));
      controller.abort();
      expect(await pending).toBe('TIMEOUT');
      expect(logs).toEqual(['openai write failed: no answer -> TIMEOUT']);
    });

    it('is TIMEOUT when the caller gives up while the answer is read', async () => {
      const controller = new AbortController();
      const { writer } = setup([
        async () => {
          controller.abort();
          return new Response(
            new ReadableStream({
              start(stream) {
                stream.error(new TypeError('terminated'));
              },
            }),
            { status: 200 },
          );
        },
      ]);
      expect(await codeOf(writer.write(prompt, controller.signal))).toBe(
        'TIMEOUT',
      );
    });

    it('is TIMEOUT when the service itself was too slow to connect to', async () => {
      const { writer } = setup([new DOMException('timed out', 'TimeoutError')]);
      expect(await codeOf(writer.write(prompt, never()))).toBe('TIMEOUT');
    });
  });

  it('never puts the key, the record, or the story in a log or an error', async () => {
    const { writer, logs } = setup([
      refused(401, { code: 'invalid_api_key' }),
      answered(STORY, { status: 'incomplete' }),
      answered('', { output: [message({ type: 'refusal', refusal: STORY })] }),
      new TypeError(`connect failed for ${KEY}`),
    ]);
    const failures = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      failures.push(await failureOf(writer.write(prompt, never())));
    }
    const said = [...logs, ...failures.map((failure) => failure.message)].join(
      '\n',
    );
    for (const secret of [KEY, '지우', '종이컵', '깔깔', '탑']) {
      expect(said).not.toContain(secret);
    }
  });
});

describe('toWriterError', () => {
  it('reads an empty account before the status', () => {
    expect(toWriterError(429, { type: 'insufficient_quota' }).code).toBe(
      'QUOTA_EXCEEDED',
    );
    expect(
      toWriterError(400, { code: 'billing_hard_limit_reached' }).code,
    ).toBe('QUOTA_EXCEEDED');
    expect(toWriterError(429).code).toBe('RATE_LIMITED');
    expect(toWriterError(429, { code: 'rate_limit_exceeded' }).code).toBe(
      'RATE_LIMITED',
    );
  });

  it.each<[number, StoryWriterErrorCode]>([
    [400, 'UNAVAILABLE'],
    [401, 'AUTH_FAILED'],
    [403, 'AUTH_FAILED'],
    [404, 'UNAVAILABLE'],
    [408, 'TIMEOUT'],
    [409, 'UNAVAILABLE'],
    [422, 'UNAVAILABLE'],
    [429, 'RATE_LIMITED'],
    [500, 'UNAVAILABLE'],
    [503, 'UNAVAILABLE'],
  ])('reads http %i as %s', (status, code) => {
    expect(toWriterError(status).code).toBe(code);
  });
});
