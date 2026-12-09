import { readWavInfo, toneWav } from '../audio/wav.js';
import {
  ElevenLabsVoiceProvider,
  maxClipMs,
  minClipMs,
  RETRY_AFTER_MAX_MS,
  retryAfterMsOf,
  toProviderError,
} from './elevenlabs-voice-provider.js';
import type { ElevenLabsOptions } from './elevenlabs-voice-provider.js';
import { createVoiceProvider } from './voice-provider.module.js';
import { ProviderError } from './voice-provider.js';
import type { ProviderErrorCode } from './voice-provider.js';

const KEY = 'unit-test-only-elevenlabs-key';
const VOICE = 'c38kUX8pkfYO2kHyqfFy';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: BodyInit | null | undefined;
  signal: AbortSignal | null | undefined;
}

type Answer = Response | Error | ((call: Call) => Promise<Response>);

/** A stand-in for fetch that answers in order and remembers what it was sent. */
function setup(answers: Answer[], options: Partial<ElevenLabsOptions> = {}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
      signal: init?.signal,
    };
    calls.push(call);
    const answer = answers.shift();
    if (!answer) throw new Error('no answer left');
    if (answer instanceof Error) throw answer;
    return answer instanceof Response ? answer : answer(call);
  }) as typeof fetch;
  const provider = new ElevenLabsVoiceProvider({
    apiKey: KEY,
    fetchFn,
    log: (message) => logs.push(message),
    ...options,
  });
  return { provider, calls, logs };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const failure = (status: number, vendorCode?: string) =>
  json(
    status,
    vendorCode
      ? { detail: { status: vendorCode, message: 'vendor text' } }
      : { detail: 'vendor text' },
  );
const audio = (bytes: Buffer) =>
  new Response(new Uint8Array(bytes), { status: 200 });
/** One second of raw 16-bit samples at the rate the provider asks for. */
const pcm = (samples = 24000) => {
  const buffer = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    buffer.writeInt16LE((index * 37) % 2000, index * 2);
  }
  return buffer;
};

const sample = () => toneWav(1000, 200);
const clone = (provider: ElevenLabsVoiceProvider) =>
  provider.cloneVoice({
    label: 'airang-v_0001',
    sample: sample(),
    sampleContentType: 'audio/wav',
  });
const read = (provider: ElevenLabsVoiceProvider, speed?: number) =>
  provider.synthesize({
    text: '옛날 옛날에 호랑이가 살았어요.',
    providerVoiceId: VOICE,
    speed,
  });

async function codeOf(task: Promise<unknown>): Promise<{
  code: ProviderErrorCode;
  retryable: boolean;
  message: string;
}> {
  try {
    await task;
  } catch (error) {
    if (error instanceof ProviderError) {
      return {
        code: error.code,
        retryable: error.retryable,
        message: error.message,
      };
    }
    throw error;
  }
  throw new Error('expected the call to fail');
}

describe('ElevenLabsVoiceProvider', () => {
  it('is a real provider and names its model and format', () => {
    const { provider } = setup([]);
    expect(provider.name).toBe('elevenlabs');
    expect(provider.simulated).toBe(false);
    expect(provider.model).toBe('eleven_v4_turbo/pcm_24000');
    expect(setup([], { modelId: 'eleven_flash_v2_5' }).provider.model).toBe(
      'eleven_flash_v2_5/pcm_24000',
    );
  });

  it('is built by createVoiceProvider from the settings', () => {
    expect(
      createVoiceProvider('elevenlabs', 0, { apiKey: KEY }),
    ).toBeInstanceOf(ElevenLabsVoiceProvider);
    expect(() => createVoiceProvider('elevenlabs')).toThrow(
      'ElevenLabs settings are missing',
    );
  });

  describe('cloneVoice', () => {
    it('uploads the sample and returns the id of the new voice', async () => {
      const { provider, calls } = setup([
        json(200, { voice_id: VOICE, requires_verification: false }),
      ]);
      await expect(clone(provider)).resolves.toEqual({
        providerVoiceId: VOICE,
      });

      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/voices/add');
      expect(calls[0].method).toBe('POST');
      expect(calls[0].headers['xi-api-key']).toBe(KEY);
      // fetch must set the multipart boundary itself.
      expect(calls[0].headers['Content-Type']).toBeUndefined();

      const form = calls[0].body as FormData;
      expect(form.get('name')).toBe('airang-v_0001');
      const file = form.get('files') as File;
      expect(file.name).toBe('sample.wav');
      expect(file.type).toBe('audio/wav');
      expect(Buffer.from(await file.arrayBuffer()).equals(sample())).toBe(true);
      expect([...form.keys()].sort()).toEqual(['files', 'name']);
    });

    it.each([
      ['an answer without an id', json(200, { requires_verification: false })],
      ['an id that is not a plain id', json(200, { voice_id: '../voices' })],
      ['an answer that is not JSON', audio(Buffer.from('ok'))],
    ])('fails for good on %s', async (_, answer) => {
      const { provider, calls } = setup([answer]);
      expect(await codeOf(clone(provider))).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: false,
      });
      expect(calls).toHaveLength(1);
    });

    it('removes a voice that needs verification and fails for good', async () => {
      const { provider, calls } = setup([
        json(200, { voice_id: VOICE, requires_verification: true }),
        json(200, { status: 'ok' }),
      ]);
      expect(await codeOf(clone(provider))).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: false,
      });
      expect(calls.map((call) => [call.method, call.url])).toEqual([
        ['POST', 'https://api.elevenlabs.io/v1/voices/add'],
        ['DELETE', `https://api.elevenlabs.io/v1/voices/${VOICE}`],
      ]);
    });

    it.each([
      [400, undefined, 'INVALID_SAMPLE', false],
      [413, undefined, 'INVALID_SAMPLE', false],
      [422, undefined, 'INVALID_SAMPLE', false],
      [400, 'voice_limit_reached', 'QUOTA_EXCEEDED', false],
      [401, 'quota_exceeded', 'QUOTA_EXCEEDED', false],
      [401, 'invalid_api_key', 'AUTH_FAILED', false],
      [403, undefined, 'AUTH_FAILED', false],
      [429, 'too_many_concurrent_requests', 'RATE_LIMITED', true],
      [500, undefined, 'UNAVAILABLE', true],
      [503, undefined, 'UNAVAILABLE', true],
    ] as const)(
      'turns http %i %s into %s',
      async (status, vendorCode, code, retryable) => {
        const { provider } = setup([failure(status, vendorCode)]);
        expect(await codeOf(clone(provider))).toMatchObject({
          code,
          retryable,
        });
      },
    );
  });

  describe('deleteVoice', () => {
    it('asks the vendor to delete the voice', async () => {
      const { provider, calls } = setup([json(200, { status: 'ok' })]);
      await expect(provider.deleteVoice(VOICE)).resolves.toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(`https://api.elevenlabs.io/v1/voices/${VOICE}`);
      expect(calls[0].method).toBe('DELETE');
      expect(calls[0].headers['xi-api-key']).toBe(KEY);
    });

    it.each([
      [404, undefined],
      [400, 'voice_not_found'],
      [400, 'voice_does_not_exist'],
    ] as const)(
      'treats a voice that is already gone as deleted (http %i %s)',
      async (status, vendorCode) => {
        const { provider } = setup([failure(status, vendorCode)]);
        await expect(provider.deleteVoice(VOICE)).resolves.toBeUndefined();
      },
    );

    it.each(['mock_0123456789abcdef0123456789abcdef', '../user', 'a b', ''])(
      'does not send %j, which the vendor never issued',
      async (id) => {
        const { provider, calls } = setup([]);
        await expect(provider.deleteVoice(id)).resolves.toBeUndefined();
        expect(calls).toHaveLength(0);
      },
    );

    it.each([
      [401, 'invalid_api_key', 'AUTH_FAILED', false],
      [429, undefined, 'RATE_LIMITED', true],
      [500, undefined, 'UNAVAILABLE', true],
      [400, 'something_else', 'UNAVAILABLE', false],
      [422, undefined, 'UNAVAILABLE', false],
    ] as const)(
      'does not claim deletion on http %i %s',
      async (status, vendorCode, code, retryable) => {
        const { provider } = setup([failure(status, vendorCode)]);
        expect(await codeOf(provider.deleteVoice(VOICE))).toMatchObject({
          code,
          retryable,
        });
      },
    );
  });

  describe('findVoices', () => {
    const LABEL = 'airang-v_0001';
    const OTHER = 'pNInz6obpgDQGcFmaJgB';
    const listed = (...voices: unknown[]) => json(200, { voices });

    it('reads the whole list and keeps the voices with that exact name', async () => {
      const { provider, calls } = setup([
        listed(
          { voice_id: OTHER, name: 'Adam', category: 'premade' },
          { voice_id: VOICE, name: LABEL, category: 'cloned' },
          { voice_id: 'AAAAAAAAAAAAAAAAAAAA', name: `${LABEL}0` },
          { voice_id: 'BBBBBBBBBBBBBBBBBBBB', name: LABEL.toUpperCase() },
        ),
      ]);
      expect(await provider.findVoices(LABEL)).toEqual([VOICE]);
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/voices');
      expect(calls[0].method).toBe('GET');
      expect(calls[0].headers['xi-api-key']).toBe(KEY);
      // The label is compared here and never sent.
      expect(calls[0].url).not.toContain('airang');
      expect(calls[0].body).toBeUndefined();
    });

    it('returns every voice that carries the name, in the order listed', async () => {
      const { provider } = setup([
        listed(
          { voice_id: OTHER, name: LABEL },
          { voice_id: VOICE, name: LABEL },
        ),
      ]);
      expect(await provider.findVoices(LABEL)).toEqual([OTHER, VOICE]);
    });

    it('returns nothing when no voice carries the name', async () => {
      const { provider, logs } = setup([
        listed({ voice_id: OTHER, name: 'Adam' }),
        listed(),
      ]);
      expect(await provider.findVoices(LABEL)).toEqual([]);
      expect(await provider.findVoices(LABEL)).toEqual([]);
      expect(logs).toEqual([]);
    });

    it('skips entries that are not voices with a plain id', async () => {
      const { provider } = setup([
        listed(
          null,
          'voice',
          { name: LABEL },
          { voice_id: 7, name: LABEL },
          { voice_id: '../user', name: LABEL },
          { voice_id: VOICE, name: LABEL },
        ),
      ]);
      expect(await provider.findVoices(LABEL)).toEqual([VOICE]);
    });

    it.each([
      ['an answer without a list', json(200, { voice: [] })],
      ['a list that is not a list', json(200, { voices: 'none' })],
      ['an answer that is not JSON', new Response('<html>', { status: 200 })],
      ['an empty answer', json(200, null)],
    ])('does not take %s for "no such voice"', async (_, answer) => {
      const { provider, logs } = setup([answer]);
      expect(await codeOf(provider.findVoices(LABEL))).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: true,
      });
      expect(logs).toEqual([
        'elevenlabs findVoices failed: answer has no voice list',
      ]);
    });

    it.each([
      [401, 'invalid_api_key', 'AUTH_FAILED', false],
      [429, undefined, 'RATE_LIMITED', true],
      [500, undefined, 'UNAVAILABLE', true],
      [404, undefined, 'UNAVAILABLE', false],
      [400, 'voice_not_found', 'UNAVAILABLE', false],
      [400, 'something_else', 'UNAVAILABLE', false],
    ] as const)(
      'fails on http %i %s, and never says the voice is missing',
      async (status, vendorCode, code, retryable) => {
        const { provider } = setup([failure(status, vendorCode)]);
        expect(await codeOf(provider.findVoices(LABEL))).toMatchObject({
          code,
          retryable,
        });
      },
    );

    it('reports a failed connection as unavailable', async () => {
      const { provider } = setup([new TypeError('fetch failed')]);
      expect(await codeOf(provider.findVoices(LABEL))).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: true,
      });
    });
  });

  describe('synthesize', () => {
    it('sends the text and model and wraps the samples in a WAV', async () => {
      const samples = pcm();
      const { provider, calls } = setup([audio(samples)]);
      const result = await read(provider);

      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(
        `https://api.elevenlabs.io/v1/text-to-speech/${VOICE}?output_format=pcm_24000`,
      );
      expect(calls[0].method).toBe('POST');
      expect(calls[0].headers).toEqual({
        'Content-Type': 'application/json',
        'xi-api-key': KEY,
      });
      expect(JSON.parse(calls[0].body as string)).toEqual({
        text: '옛날 옛날에 호랑이가 살았어요.',
        model_id: 'eleven_v4_turbo',
      });

      expect(result.contentType).toBe('audio/wav');
      expect(result.durationMs).toBe(1000);
      expect(readWavInfo(result.audio)).toMatchObject({
        sampleRate: 24000,
        channels: 1,
        bitsPerSample: 16,
        dataBytes: samples.length,
      });
      expect(result.audio.subarray(44).equals(samples)).toBe(true);
    });

    it('sends the speed only when it is not the normal pace', async () => {
      const { provider, calls } = setup([audio(pcm()), audio(pcm())], {
        modelId: 'eleven_flash_v2_5',
      });
      await read(provider, 0.8);
      await read(provider, 1);
      expect(JSON.parse(calls[0].body as string)).toEqual({
        text: '옛날 옛날에 호랑이가 살았어요.',
        model_id: 'eleven_flash_v2_5',
        voice_settings: { speed: 0.8 },
      });
      expect(JSON.parse(calls[1].body as string)).not.toHaveProperty(
        'voice_settings',
      );
    });

    it('keeps a WAV answer as it is', async () => {
      const wav = toneWav(700, 300, 22050);
      const { provider } = setup([audio(wav)]);
      const result = await read(provider);
      expect(result.audio.equals(wav)).toBe(true);
      expect(result.durationMs).toBe(700);
    });

    it.each([
      ['nothing', Buffer.alloc(0)],
      ['half a sample', Buffer.alloc(4801)],
      ['a broken WAV', Buffer.from('RIFF0000WAVEnope')],
      ['an empty WAV', toneWav(1, 200).subarray(0, 44)],
    ])('retries later when the answer is %s', async (_, bytes) => {
      const { provider, logs } = setup([audio(bytes)]);
      expect(await codeOf(read(provider))).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: true,
      });
      expect(logs).toEqual([
        'elevenlabs synthesize failed: answer is not usable audio',
      ]);
    });

    describe('a clip too long for its sentence', () => {
      const SHOUT = '어흥! 누가 나 좀 도와줘!';
      const seconds = (value: number) => pcm(Math.round(value * 24000));
      const shout = (provider: ElevenLabsVoiceProvider) =>
        provider.synthesize({ text: SHOUT, providerVoiceId: VOICE });

      it('is refused, and may be asked for again', async () => {
        // What the real service once sent for these 15 characters.
        const { provider, logs } = setup([audio(seconds(28.4))]);
        expect(await codeOf(shout(provider))).toMatchObject({
          code: 'UNAVAILABLE',
          retryable: true,
        });
        expect(logs).toEqual([
          'elevenlabs synthesize failed: clip is 28.4 s for 15 characters -> UNAVAILABLE',
        ]);
        expect(logs.join()).not.toContain('어흥');
      });

      it('is not what the other models sent for the same sentence', async () => {
        for (const length of [1.9, 2.08, 2.48, 2.56]) {
          const { provider, logs } = setup([audio(seconds(length))]);
          expect((await shout(provider)).durationMs).toBe(
            Math.round(length * 1000),
          );
          expect(logs).toEqual([]);
        }
      });

      it('starts at two seconds and six tenths of a second a character', async () => {
        expect(maxClipMs(15)).toBe(11000);
        const limit = maxClipMs('옛날 옛날에 호랑이가 살았어요.'.length);
        expect(limit).toBe(12200);

        const at = setup([audio(seconds(limit / 1000))]);
        expect((await read(at.provider)).durationMs).toBe(limit);
        const over = setup([audio(seconds((limit + 1) / 1000))]);
        expect((await codeOf(read(over.provider))).code).toBe('UNAVAILABLE');
      });

      it('allows more time when the sentence is read slowly', async () => {
        expect(maxClipMs(17, 0.8)).toBe(15250);
        const slow = setup([audio(seconds(13))]);
        expect((await read(slow.provider, 0.8)).durationMs).toBe(13000);
        const normal = setup([audio(seconds(13))]);
        expect((await codeOf(read(normal.provider))).code).toBe('UNAVAILABLE');
      });

      it('is refused when it comes as a WAV file too', async () => {
        const { provider } = setup([audio(toneWav(13000, 300, 22050))]);
        expect((await codeOf(read(provider))).code).toBe('UNAVAILABLE');
      });
    });

    it.each([
      ['empty text', { text: '   ', providerVoiceId: VOICE }, 'INVALID_TEXT'],
      [
        'a speed out of range',
        { text: '안녕', providerVoiceId: VOICE, speed: 2 },
        'INVALID_TEXT',
      ],
      [
        'a voice id from another provider',
        { text: '안녕', providerVoiceId: 'mock_0123' },
        'VOICE_NOT_FOUND',
      ],
      [
        'a voice id that would change the path',
        { text: '안녕', providerVoiceId: '../../v1/user' },
        'VOICE_NOT_FOUND',
      ],
    ] as const)(
      'refuses %s without calling the vendor',
      async (_, input, code) => {
        const { provider, calls } = setup([]);
        expect(await codeOf(provider.synthesize(input))).toMatchObject({
          code,
          retryable: false,
        });
        expect(calls).toHaveLength(0);
      },
    );

    it.each([
      [404, undefined, 'VOICE_NOT_FOUND', false],
      [400, 'voice_not_found', 'VOICE_NOT_FOUND', false],
      [400, 'max_character_limit_exceeded', 'INVALID_TEXT', false],
      [422, undefined, 'INVALID_TEXT', false],
      [401, 'quota_exceeded', 'QUOTA_EXCEEDED', false],
      [401, 'invalid_api_key', 'AUTH_FAILED', false],
      [408, undefined, 'TIMEOUT', true],
      [429, 'system_busy', 'RATE_LIMITED', true],
      [502, undefined, 'UNAVAILABLE', true],
    ] as const)(
      'turns http %i %s into %s',
      async (status, vendorCode, code, retryable) => {
        const { provider } = setup([failure(status, vendorCode)]);
        expect(await codeOf(read(provider))).toMatchObject({ code, retryable });
      },
    );

    it('gives up when the vendor does not answer in time', async () => {
      const { provider, calls, logs } = setup(
        [
          (call) =>
            new Promise<Response>((_, reject) => {
              call.signal?.addEventListener('abort', () =>
                reject(call.signal?.reason as Error),
              );
            }),
        ],
        { timeoutMs: 30 },
      );
      const startedAt = Date.now();
      expect(await codeOf(read(provider))).toMatchObject({
        code: 'TIMEOUT',
        retryable: true,
      });
      expect(Date.now() - startedAt).toBeLessThan(2000);
      expect(calls[0].signal).toBeInstanceOf(AbortSignal);
      expect(logs).toEqual([
        'elevenlabs synthesize failed: no answer -> TIMEOUT',
      ]);
    });

    it('reports a failed connection as unavailable', async () => {
      const { provider } = setup([new TypeError('fetch failed')]);
      expect(await codeOf(read(provider))).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: true,
      });
    });

    it('reports an answer that breaks off as unavailable', async () => {
      const broken = new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(100));
            controller.error(new TypeError('terminated'));
          },
        }),
        { status: 200 },
      );
      const { provider } = setup([broken]);
      expect(await codeOf(read(provider))).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: true,
      });
    });
  });

  describe('what leaves the provider', () => {
    it('uses another address when one is given, without a doubled slash', async () => {
      const { provider, calls } = setup([json(200, { status: 'ok' })], {
        baseUrl: 'https://api.eu.residency.elevenlabs.io/',
      });
      await provider.deleteVoice(VOICE);
      expect(calls[0].url).toBe(
        `https://api.eu.residency.elevenlabs.io/v1/voices/${VOICE}`,
      );
    });

    it('never puts the key or the vendor text in an error or a log line', async () => {
      const { provider, logs } = setup([
        json(401, {
          detail: {
            status: 'invalid_api_key',
            message: `The key ${KEY} is not valid for user someone@example.com`,
          },
        }),
      ]);
      const error = await codeOf(read(provider));
      expect(error.message).toBe('AUTH_FAILED');
      expect(logs).toEqual([
        'elevenlabs synthesize failed: http 401 invalid_api_key -> AUTH_FAILED',
      ]);
      expect(JSON.stringify([error, logs])).not.toContain(KEY);
      expect(JSON.stringify([error, logs])).not.toContain('someone@');
    });

    it.each([
      ['a sentence', { detail: { status: `bad key ${KEY}` } }],
      ['a number', { detail: { status: 42 } }],
      ['missing, with a text detail', { detail: 'plain text' }],
      ['in another shape', { error: 'invalid_output_format' }],
      ['missing, with a null body', null],
    ])('ignores a vendor code that is %s', async (_, body) => {
      const { provider, logs } = setup([json(400, body)]);
      expect((await codeOf(read(provider))).code).toBe('INVALID_TEXT');
      expect(logs).toEqual([
        'elevenlabs synthesize failed: http 400 -> INVALID_TEXT',
      ]);
    });

    it('reads the vendor code from detail.code as well', async () => {
      const { provider } = setup([
        json(400, { detail: { code: 'voice_not_found' } }),
      ]);
      expect((await codeOf(read(provider))).code).toBe('VOICE_NOT_FOUND');
    });

    it('says nothing when a request succeeds', async () => {
      const { provider, logs } = setup([audio(pcm())]);
      await read(provider);
      expect(logs).toEqual([]);
    });
  });
});

// What api.elevenlabs.io answered on 2026-11-16, with the message left out.
describe('answers recorded from the real service', () => {
  const recorded = (
    status: number,
    type: string,
    code: string,
    vendorStatus: string,
  ) =>
    json(status, {
      detail: {
        type,
        code,
        message: 'vendor text',
        status: vendorStatus,
        request_id: 'r_0001',
      },
    });

  it('reports a plan without voice cloning as a plan limit, not a bad sample', async () => {
    const { provider, logs } = setup([
      recorded(
        400,
        'payment_required',
        'paid_plan_required',
        'can_not_use_instant_voice_cloning',
      ),
    ]);
    expect(await codeOf(clone(provider))).toMatchObject({
      code: 'QUOTA_EXCEEDED',
      retryable: false,
    });
    expect(logs).toEqual([
      'elevenlabs cloneVoice failed: http 400 can_not_use_instant_voice_cloning -> QUOTA_EXCEEDED',
    ]);
  });

  it('reports a key of the wrong length as a key problem, not a bad sentence', async () => {
    const { provider } = setup([
      recorded(
        400,
        'authentication_error',
        'invalid_api_key',
        'invalid_api_key_length',
      ),
    ]);
    expect(await codeOf(read(provider))).toMatchObject({
      code: 'AUTH_FAILED',
      retryable: false,
    });
  });

  it('reports a key without the permission as a key problem', async () => {
    const { provider, logs } = setup([
      recorded(
        401,
        'authentication_error',
        'unauthorized',
        'missing_permissions',
      ),
    ]);
    expect((await codeOf(read(provider))).code).toBe('AUTH_FAILED');
    expect(logs).toEqual([
      'elevenlabs synthesize failed: http 401 missing_permissions -> AUTH_FAILED',
    ]);
  });

  it('reports a voice that is gone when reading', async () => {
    const { provider } = setup([
      recorded(404, 'not_found', 'voice_not_found', 'voice_not_found'),
    ]);
    expect((await codeOf(read(provider))).code).toBe('VOICE_NOT_FOUND');
  });

  it('counts a voice that is gone as deleted', async () => {
    const { provider } = setup([
      recorded(400, 'not_found', 'voice_not_found', 'voice_does_not_exist'),
    ]);
    await expect(provider.deleteVoice(VOICE)).resolves.toBeUndefined();
  });
});

describe('toProviderError', () => {
  it('lets a used-up plan win over the http status', () => {
    for (const status of [400, 401, 403, 429]) {
      expect(
        toProviderError('synthesize', status, { status: 'quota_exceeded' })
          .code,
      ).toBe('QUOTA_EXCEEDED');
    }
  });

  it('does not retry a used-up plan', () => {
    expect(
      toProviderError('cloneVoice', 400, { status: 'voice_limit_reached' }),
    ).toMatchObject({ code: 'QUOTA_EXCEEDED', retryable: false });
  });

  it.each([
    ['its exact case', { status: 'can_not_use_instant_voice_cloning' }],
    ['its wider code', { code: 'paid_plan_required' }],
    ['its family', { type: 'payment_required' }],
  ])('sees a plan limit by %s alone', (_, vendor) => {
    expect(toProviderError('cloneVoice', 400, vendor).code).toBe(
      'QUOTA_EXCEEDED',
    );
  });

  it('sees a plan limit by the http status alone', () => {
    expect(toProviderError('synthesize', 402).code).toBe('QUOTA_EXCEEDED');
  });

  it('lets a plan limit win over a key problem', () => {
    expect(
      toProviderError('synthesize', 401, {
        type: 'authentication_error',
        status: 'quota_exceeded',
      }).code,
    ).toBe('QUOTA_EXCEEDED');
  });

  it('sees a key problem by its family whatever the http status', () => {
    for (const operation of ['cloneVoice', 'synthesize'] as const) {
      expect(
        toProviderError(operation, 400, { type: 'authentication_error' }),
      ).toMatchObject({ code: 'AUTH_FAILED', retryable: false });
    }
  });

  it('does not take any missing thing for a missing voice', () => {
    expect(toProviderError('synthesize', 400, { type: 'not_found' }).code).toBe(
      'INVALID_TEXT',
    );
  });

  it('names what was wrong with the request by operation', () => {
    expect(toProviderError('cloneVoice', 400).code).toBe('INVALID_SAMPLE');
    expect(toProviderError('synthesize', 400).code).toBe('INVALID_TEXT');
    expect(toProviderError('deleteVoice', 400)).toMatchObject({
      code: 'UNAVAILABLE',
      retryable: false,
    });
  });

  it('does not read a failed listing as a missing voice', () => {
    expect(toProviderError('findVoices', 404)).toMatchObject({
      code: 'UNAVAILABLE',
      retryable: false,
    });
    expect(
      toProviderError('findVoices', 400, { code: 'voice_not_found' }).code,
    ).toBe('UNAVAILABLE');
    expect(toProviderError('findVoices', 402).code).toBe('QUOTA_EXCEEDED');
  });
});

describe('ElevenLabsVoiceProvider and where its key may go', () => {
  it('never follows a redirect, on any request', async () => {
    const seen: Array<RequestInit['redirect']> = [];
    const answers = [
      json(200, { voice_id: VOICE }),
      json(200, { voices: [] }),
      new Response(null, { status: 200 }),
      audio(pcm()),
    ];
    const provider = new ElevenLabsVoiceProvider({
      apiKey: KEY,
      fetchFn: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seen.push(init?.redirect);
        return answers.shift() as Response;
      }) as typeof fetch,
    });
    await clone(provider);
    await provider.findVoices('airang-v_0001');
    await provider.deleteVoice(VOICE);
    await read(provider);
    // Followed, a redirect would carry xi-api-key to the address it names.
    expect(seen).toEqual(['error', 'error', 'error', 'error']);
  });

  it('reports a refused redirect as a failure that may pass', async () => {
    const { provider } = setup([new TypeError('fetch failed')]);
    expect(await codeOf(read(provider))).toMatchObject({
      code: 'UNAVAILABLE',
      retryable: true,
    });
  });
});

describe('ElevenLabsVoiceProvider.cloneVoice and the bytes it sends', () => {
  it('sends the sample byte for byte, also when it is part of a larger buffer', async () => {
    const whole = Buffer.concat([
      Buffer.alloc(7, 1),
      sample(),
      Buffer.alloc(5, 2),
    ]);
    const part = whole.subarray(7, whole.length - 5);
    expect(part.byteOffset).not.toBe(0);
    const { provider, calls } = setup([json(200, { voice_id: VOICE })]);
    await provider.cloneVoice({
      label: 'airang-v_0001',
      sample: part,
      sampleContentType: 'audio/wav',
    });
    const file = (calls[0].body as FormData).get('files') as Blob;
    expect(file.type).toBe('audio/wav');
    expect(Buffer.from(await file.arrayBuffer()).equals(sample())).toBe(true);
  });
});

describe('ElevenLabsVoiceProvider and how long it waits', () => {
  /** Never answers: it ends when the request's own time limit does. */
  const silent = (async (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(init.signal?.reason),
      );
    })) as typeof fetch;

  it('gives the requests that make nothing a shorter limit', async () => {
    const provider = new ElevenLabsVoiceProvider({
      apiKey: KEY,
      fetchFn: silent,
      timeoutMs: 60000,
      lookupTimeoutMs: 30,
    });
    // With the long limit these two would outlast the test.
    expect(await codeOf(provider.findVoices('airang-v_0001'))).toMatchObject({
      code: 'TIMEOUT',
    });
    expect(await codeOf(provider.deleteVoice(VOICE))).toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('never gives them more than the limit of every request', async () => {
    const provider = new ElevenLabsVoiceProvider({
      apiKey: KEY,
      fetchFn: silent,
      timeoutMs: 30,
    });
    expect(await codeOf(provider.findVoices('airang-v_0001'))).toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('says that it keeps the voices it was given', () => {
    expect(setup([]).provider.keepsVoices).toBe(true);
  });
});

describe('retryAfterMsOf', () => {
  const NOW = Date.parse('2026-11-22T00:00:00Z');

  it.each([
    ['2', 2000],
    [' 15 ', 15000],
    ['Sun, 22 Nov 2026 00:00:07 GMT', 7000],
  ])('reads %j', (value, expected) => {
    expect(retryAfterMsOf(value, NOW)).toBe(expected);
  });

  it('never asks a story to wait longer than its limit', () => {
    expect(retryAfterMsOf('3600', NOW)).toBe(RETRY_AFTER_MAX_MS);
  });

  it.each([null, '', '0', '-5', 'soon', 'Sat, 21 Nov 2026 23:59:00 GMT'])(
    'has nothing to say for %j',
    (value) => {
      expect(retryAfterMsOf(value, NOW)).toBeUndefined();
    },
  );

  it('is passed on with the failure it came with', async () => {
    const limited = new Response(JSON.stringify({ detail: 'vendor text' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '3' },
    });
    const { provider } = setup([limited, failure(429)]);
    const asked = await read(provider).catch((error: unknown) => error);
    expect(asked).toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 3000 });
    const plain = await read(provider).catch((error: unknown) => error);
    expect(plain).toMatchObject({ code: 'RATE_LIMITED' });
    expect((plain as ProviderError).retryAfterMs).toBeUndefined();
  });
});

// The identifiers the vendor uses for a wrong model were never observed. These
// are stand-ins that name a model the way its other identifiers name a voice.
describe('toProviderError and a refusal that names the model', () => {
  it.each([
    ['its exact case', { status: 'model_not_found' }],
    ['its wider code', { code: 'invalid_model_id' }],
    ['its family', { type: 'unsupported_model' }],
  ])('does not call the sentence invalid, by %s', (_, vendor) => {
    for (const status of [400, 422]) {
      expect(toProviderError('synthesize', status, vendor)).toMatchObject({
        code: 'UNAVAILABLE',
        retryable: false,
      });
    }
  });

  it('does not call the sample invalid either', () => {
    expect(
      toProviderError('cloneVoice', 400, { status: 'model_not_found' }),
    ).toMatchObject({ code: 'UNAVAILABLE', retryable: false });
  });

  it('still calls the sentence invalid for any other refusal', () => {
    expect(
      toProviderError('synthesize', 400, { status: 'remodeled_text' }).code,
    ).toBe('INVALID_TEXT');
    expect(toProviderError('synthesize', 422).code).toBe('INVALID_TEXT');
  });

  it('lets the nearer reasons win', () => {
    expect(
      toProviderError('synthesize', 404, { status: 'model_not_found' }).code,
    ).toBe('VOICE_NOT_FOUND');
    expect(
      toProviderError('synthesize', 401, { status: 'model_not_found' }).code,
    ).toBe('AUTH_FAILED');
  });
});

describe('ElevenLabsVoiceProvider.synthesize and a clip too short for its sentence', () => {
  const seconds = (value: number) => pcm(Math.round(value * 24000));
  const TEXT = '옛날 옛날에 호랑이가 살았어요.';

  it('is refused, and may be asked for again', async () => {
    // 200 samples: what a connection that was cut leaves, or a broken clip.
    const { provider, logs } = setup([audio(pcm(200))]);
    expect(await codeOf(read(provider))).toMatchObject({
      code: 'UNAVAILABLE',
      retryable: true,
    });
    expect(logs).toEqual([
      'elevenlabs synthesize failed: clip is 8 ms for 17 characters -> UNAVAILABLE',
    ]);
    expect(logs.join()).not.toContain('호랑이');
  });

  it('refuses text that was sent with status 200 where audio should be', async () => {
    // An even number of bytes used to be read as samples: a millisecond of noise.
    const page = Buffer.from(
      JSON.stringify({ detail: 'temporarily unavailable' }),
    );
    expect(page.length % 2).toBe(0);
    const { provider } = setup([new Response(new Uint8Array(page))]);
    expect((await codeOf(read(provider))).code).toBe('UNAVAILABLE');
  });

  it('starts at 25 characters a second and never under 150 ms', async () => {
    expect(minClipMs(TEXT.length)).toBe(680);
    expect(minClipMs(1)).toBe(150);
    expect(minClipMs(3)).toBe(150);
    expect(minClipMs(4)).toBe(160);

    const at = setup([audio(seconds(0.68))]);
    expect((await read(at.provider)).durationMs).toBe(680);
    const under = setup([audio(seconds(0.679))]);
    expect((await codeOf(read(under.provider))).code).toBe('UNAVAILABLE');
  });

  it('asks for more when the sentence is read slowly, and less when fast', async () => {
    expect(minClipMs(17, 0.8)).toBe(850);
    expect(minClipMs(17, 1.2)).toBe(567);
    const slow = setup([audio(seconds(0.7))]);
    expect((await codeOf(read(slow.provider, 0.8))).code).toBe('UNAVAILABLE');
    const normal = setup([audio(seconds(0.7))]);
    expect((await read(normal.provider)).durationMs).toBe(700);
  });

  it('lets through what the real service sent', async () => {
    // 1.7 to 3.5 seconds for sentences of 13 to 24 characters (docs/elevenlabs.md).
    for (const [characters, length] of [
      [13, 1.7],
      [24, 3.5],
      [15, 1.9],
    ] as const) {
      expect(length * 1000).toBeGreaterThan(minClipMs(characters) * 2);
    }
  });
});
