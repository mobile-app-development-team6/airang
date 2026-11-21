import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { IN_MEMORY, openDatabase } from '../database/database.js';
import type { Database } from '../database/database.js';
import { MockVoiceProvider } from '../provider/mock-voice-provider.js';
import { ProviderError } from '../provider/voice-provider.js';
import type {
  SynthesizedAudio,
  SynthesizeInput,
  VoiceProvider,
} from '../provider/voice-provider.js';
import { voiceIdFor, voiceLabel } from '../voices/voice-recovery.js';
import { VoiceRepository } from '../voices/voice.repository.js';
import type { VoiceStatus } from '../voices/voice.repository.js';
import { AudioCache } from './audio-cache.js';
import { LocalAudioStorage } from './audio-storage.js';
import {
  LOOKUP_RETRIES,
  SentenceAudioError,
  SentenceAudioService,
} from './sentence-audio.service.js';
import { readWavInfo, toneWav } from './wav.js';

/** A mock whose synthesis waits until the test lets it through. */
class GatedProvider extends MockVoiceProvider {
  active = 0;
  peak = 0;
  readonly order: string[] = [];
  private readonly gates: Array<() => void> = [];

  /** Lets the oldest waiting synthesis finish. */
  release(): void {
    this.gates.shift()?.();
  }

  get waiting(): number {
    return this.gates.length;
  }

  override async synthesize(input: SynthesizeInput): Promise<SynthesizedAudio> {
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
    this.order.push(input.text);
    await new Promise<void>((resolve) => this.gates.push(resolve));
    this.active -= 1;
    return super.synthesize(input);
  }
}

class NextModelProvider extends MockVoiceProvider {
  override readonly model = 'mock-tone-v2';
}

const VOICE = 'v_mom';
const MOCK_ID = `mock_${'1'.repeat(32)}`;

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'airang-ai-sentence-'));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function addVoice(
  db: Database,
  voiceId: string,
  status: VoiceStatus = 'ready',
  provider = 'mock',
  providerVoiceId: string | null = MOCK_ID,
) {
  new VoiceRepository(db).insert({
    voiceId,
    familyId: 'family-1',
    requestKey: `key-${voiceId}`,
    fingerprint: 'print',
    status,
    provider,
    providerVoiceId,
  });
}

function setup<P extends VoiceProvider = MockVoiceProvider>(
  options: {
    provider?: P;
    db?: Database;
    concurrency?: number;
    retryBaseMs?: number;
    recordsDurable?: boolean;
  } = {},
) {
  const db = options.db ?? openDatabase(IN_MEMORY);
  const provider = (options.provider ?? new MockVoiceProvider()) as P;
  const storage = new LocalAudioStorage(directory);
  const cache = new AudioCache(db, storage);
  const values: Record<string, number | boolean> = {
    TTS_CONCURRENCY: options.concurrency ?? 3,
    TTS_RETRY_BASE_MS: options.retryBaseMs ?? 0,
    VOICE_RECORDS_DURABLE: options.recordsDurable ?? true,
  };
  const config = {
    getOrThrow: (name: string) => values[name],
  } as unknown as ConfigService;
  const service = new SentenceAudioService(db, provider, cache, config);
  if (!options.db) addVoice(db, VOICE);
  return { db, provider, storage, cache, service };
}

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(SentenceAudioError);
  return (error as SentenceAudioError).code;
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const TEXT = '옛날 옛날에 곰이 살았어요.';

describe('SentenceAudioService cache', () => {
  it('generates a clip, stores it, and reports its length', async () => {
    const { service, storage, provider } = setup();
    const audio = await service.synthesize({ voiceId: VOICE, text: TEXT });

    expect(audio).toEqual({
      cacheKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      fileName: `${audio.cacheKey}.wav`,
      contentType: 'audio/wav',
      durationMs: 15 * 90,
      cached: false,
    });
    const stored = storage.read(audio.fileName);
    expect(stored && readWavInfo(stored).durationMs).toBe(audio.durationMs);
    expect(provider.calls.at(-1)).toMatchObject({
      providerVoiceId: MOCK_ID,
      text: TEXT,
    });
  });

  it('answers the second request from the cache without calling the provider', async () => {
    const { service, provider } = setup();
    const first = await service.synthesize({ voiceId: VOICE, text: TEXT });
    const second = await service.synthesize({ voiceId: VOICE, text: TEXT });

    expect(second).toEqual({ ...first, cached: true });
    expect(provider.callCount('synthesize')).toBe(1);
  });

  it('reuses a whole story on the second pass', async () => {
    const { service, provider } = setup();
    const story = ['하나.', '둘.', '셋.', '넷.', '다섯.'];
    for (const text of story)
      await service.synthesize({ voiceId: VOICE, text });
    expect(provider.callCount('synthesize')).toBe(5);

    const again = await Promise.all(
      story.map((text) => service.synthesize({ voiceId: VOICE, text })),
    );
    expect(again.every((audio) => audio.cached)).toBe(true);
    expect(provider.callCount('synthesize')).toBe(5);
  });

  it('generates only the sentences of a role whose voice changed', async () => {
    const { service, provider, db } = setup();
    addVoice(db, 'v_dad', 'ready', 'mock', `mock_${'2'.repeat(32)}`);
    const narration = ['호랑이가 나타났어요.', '오누이는 달아났어요.'];
    const tiger = ['떡 하나 주면 안 잡아먹지!', '문 열어라.'];
    for (const text of [...narration, ...tiger]) {
      await service.synthesize({ voiceId: VOICE, text });
    }
    const before = provider.callCount('synthesize');

    // Same story, but the tiger is now read by another voice.
    for (const text of narration)
      await service.synthesize({ voiceId: VOICE, text });
    for (const text of tiger)
      await service.synthesize({ voiceId: 'v_dad', text });

    const added = provider.calls.slice(-(provider.calls.length - before));
    expect(provider.callCount('synthesize') - before).toBe(2);
    expect(added.map((call) => call.text)).toEqual(tiger);
  });

  it('keeps separate clips per voice, speed, and text', async () => {
    const { service, db } = setup();
    addVoice(db, 'v_dad', 'ready', 'mock', `mock_${'2'.repeat(32)}`);
    const keys = new Set(
      (
        await Promise.all([
          service.synthesize({ voiceId: VOICE, text: TEXT }),
          service.synthesize({ voiceId: 'v_dad', text: TEXT }),
          service.synthesize({ voiceId: VOICE, text: TEXT, speed: 0.9 }),
          service.synthesize({ voiceId: VOICE, text: '다른 문장이에요.' }),
        ])
      ).map((audio) => audio.cacheKey),
    );
    expect(keys.size).toBe(4);
  });

  it('treats spacing and line breaks as the same sentence', async () => {
    const { service, provider } = setup();
    const first = await service.synthesize({ voiceId: VOICE, text: TEXT });
    const second = await service.synthesize({
      voiceId: VOICE,
      text: `  옛날  옛날에\n곰이 살았어요. `,
    });
    expect(second.cacheKey).toBe(first.cacheKey);
    expect(provider.callCount('synthesize')).toBe(1);
  });

  it('treats speed 1 and no speed as the same clip', async () => {
    const { service } = setup();
    const first = await service.synthesize({ voiceId: VOICE, text: TEXT });
    const second = await service.synthesize({
      voiceId: VOICE,
      text: TEXT,
      speed: 1,
    });
    expect(second).toEqual({ ...first, cached: true });
  });

  it('uses a new key when the provider model changes', async () => {
    const db = openDatabase(IN_MEMORY);
    addVoice(db, VOICE);
    const old = setup({ db });
    const first = await old.service.synthesize({ voiceId: VOICE, text: TEXT });

    const next = setup({ db, provider: new NextModelProvider() });
    const second = await next.service.synthesize({
      voiceId: VOICE,
      text: TEXT,
    });
    expect(second.cacheKey).not.toBe(first.cacheKey);
    expect(second.cached).toBe(false);
  });

  it('generates again when the file is missing', async () => {
    const { service, storage, provider } = setup();
    const first = await service.synthesize({ voiceId: VOICE, text: TEXT });
    storage.delete(first.fileName);

    const second = await service.synthesize({ voiceId: VOICE, text: TEXT });
    expect(second.cached).toBe(false);
    expect(storage.exists(second.fileName)).toBe(true);
    expect(provider.callCount('synthesize')).toBe(2);
  });

  it('survives a restart', async () => {
    const path = join(directory, 'ai.sqlite');
    const before = openDatabase(path);
    addVoice(before, VOICE);
    const first = await setup({ db: before }).service.synthesize({
      voiceId: VOICE,
      text: TEXT,
    });
    before.close();

    const after = openDatabase(path);
    const restarted = setup({ db: after });
    expect(
      await restarted.service.synthesize({ voiceId: VOICE, text: TEXT }),
    ).toEqual({ ...first, cached: true });
    expect(restarted.provider.callCount('synthesize')).toBe(0);
    after.close();
  });
});

describe('SentenceAudioService concurrency', () => {
  it('makes one provider call for the same sentence requested at once', async () => {
    const { service, provider } = setup({ provider: new GatedProvider() });
    const requests = [1, 2, 3].map(() =>
      service.synthesize({ voiceId: VOICE, text: TEXT }),
    );
    await tick();
    expect(provider.waiting).toBe(1);
    provider.release();

    const results = await Promise.all(requests);
    expect(new Set(results.map((audio) => audio.cacheKey)).size).toBe(1);
    expect(provider.callCount('synthesize')).toBe(1);
  });

  it('runs at most three provider calls at a time, in the order requested', async () => {
    const { service, provider } = setup({ provider: new GatedProvider() });
    const texts = Array.from({ length: 8 }, (_, index) => `문장 ${index}번.`);
    const requests = texts.map((text) =>
      service.synthesize({ voiceId: VOICE, text }),
    );
    await tick();
    expect(provider.active).toBe(3);

    for (let finished = 0; finished < texts.length; finished += 1) {
      provider.release();
      await tick();
    }
    await Promise.all(requests);
    expect(provider.peak).toBe(3);
    expect(provider.order).toEqual(texts);
  });

  it('follows the configured limit', async () => {
    const { service, provider } = setup({
      provider: new GatedProvider(),
      concurrency: 1,
    });
    const requests = ['하나.', '둘.'].map((text) =>
      service.synthesize({ voiceId: VOICE, text }),
    );
    await tick();
    expect(provider.active).toBe(1);
    provider.release();
    await tick();
    provider.release();
    await Promise.all(requests);
    expect(provider.peak).toBe(1);
  });
});

describe('SentenceAudioService failures', () => {
  it('retries a temporary failure and then succeeds', async () => {
    const { service, provider } = setup();
    provider.failNext('synthesize', new ProviderError('UNAVAILABLE'), 2);
    const audio = await service.synthesize({ voiceId: VOICE, text: TEXT });
    expect(audio.cached).toBe(false);
    expect(provider.callCount('synthesize')).toBe(3);
  });

  it('gives up after three retries and caches nothing', async () => {
    const { service, provider, db } = setup();
    provider.failNext('synthesize', new ProviderError('TIMEOUT'), 4);
    expect(
      await codeOf(() => service.synthesize({ voiceId: VOICE, text: TEXT })),
    ).toBe('TIMEOUT');
    expect(provider.callCount('synthesize')).toBe(4);
    expect(db.prepare('SELECT count(*) AS n FROM audio_cache').get()).toEqual({
      n: 0,
    });

    // The failure was not remembered: the next request tries again.
    expect(
      (await service.synthesize({ voiceId: VOICE, text: TEXT })).cached,
    ).toBe(false);
  });

  it('does not retry a failure that cannot succeed', async () => {
    const { service, provider } = setup();
    provider.failNext('synthesize', new ProviderError('AUTH_FAILED'));
    expect(
      await codeOf(() => service.synthesize({ voiceId: VOICE, text: TEXT })),
    ).toBe('AUTH_FAILED');
    expect(provider.callCount('synthesize')).toBe(1);
  });

  it.each([
    ['empty text', { text: '   ' }],
    ['a speed that is too slow', { text: TEXT, speed: 0.5 }],
    ['a speed that is too fast', { text: TEXT, speed: 1.5 }],
  ])('rejects %s before calling the provider', async (_label, input) => {
    const { service, provider } = setup();
    expect(
      await codeOf(() => service.synthesize({ voiceId: VOICE, ...input })),
    ).toBe('INVALID_TEXT');
    expect(provider.callCount('synthesize')).toBe(0);
  });

  it.each<[string, VoiceStatus | null]>([
    ['unknown', null],
    ['still being created', 'pending'],
    ['failed', 'failed'],
    ['being deleted', 'deleting'],
    ['deleted', 'deleted'],
  ])('refuses a voice that is %s', async (_label, status) => {
    const { service, provider, db } = setup();
    if (status) addVoice(db, 'v_other', status);
    expect(
      await codeOf(() =>
        service.synthesize({ voiceId: 'v_other', text: TEXT }),
      ),
    ).toBe('VOICE_NOT_READY');
    expect(provider.callCount('synthesize')).toBe(0);
  });

  it('refuses a voice made by another provider', async () => {
    const { service, provider, db } = setup();
    addVoice(db, 'v_real', 'ready', 'elevenlabs', 'ext_1');
    expect(
      await codeOf(() => service.synthesize({ voiceId: 'v_real', text: TEXT })),
    ).toBe('VOICE_PROVIDER_CHANGED');
    expect(provider.callCount('synthesize')).toBe(0);
  });

  it('does not serve cached audio of a voice that is no longer ready', async () => {
    const { service, db } = setup();
    await service.synthesize({ voiceId: VOICE, text: TEXT });
    new VoiceRepository(db).update(VOICE, { status: 'deleting' });
    expect(
      await codeOf(() => service.synthesize({ voiceId: VOICE, text: TEXT })),
    ).toBe('VOICE_NOT_READY');
  });

  it('throws away audio of a voice deleted while it was being generated', async () => {
    const { service, provider, db, cache } = setup({
      provider: new GatedProvider(),
    });
    const request = service.synthesize({ voiceId: VOICE, text: TEXT });
    await tick();

    new VoiceRepository(db).update(VOICE, { status: 'deleting' });
    cache.purgeVoice(VOICE);
    provider.release();

    expect(await codeOf(() => request)).toBe('VOICE_NOT_READY');
    expect(db.prepare('SELECT count(*) AS n FROM audio_cache').get()).toEqual({
      n: 0,
    });
  });
});

// A host that wipes the disk on every restart: the provider still holds the
// voice and the service has no record of it.
describe('SentenceAudioService and a voice it has no record of', () => {
  const LOST = voiceIdFor('family-1', 'key-1');

  async function lose() {
    const provider = new MockVoiceProvider();
    const { providerVoiceId } = await provider.cloneVoice({
      label: voiceLabel(LOST),
      sample: toneWav(1000, 200),
      sampleContentType: 'audio/wav',
    });
    provider.calls.length = 0;
    return {
      ...setup({ provider, db: openDatabase(IN_MEMORY) }),
      providerVoiceId,
    };
  }

  it('finds the voice at the provider and reads in it', async () => {
    const { service, provider, db, providerVoiceId } = await lose();
    const audio = await service.synthesize({ voiceId: LOST, text: TEXT });
    expect(audio.cached).toBe(false);
    expect(provider.calls.map((call) => call.operation)).toEqual([
      'findVoices',
      'synthesize',
    ]);
    expect(provider.calls[1].providerVoiceId).toBe(providerVoiceId);
    expect(new VoiceRepository(db).get(LOST)).toMatchObject({
      status: 'ready',
      providerVoiceId,
    });
  });

  it('asks the provider once for a whole story', async () => {
    const { service, provider } = await lose();
    await Promise.all(
      ['하나.', '둘.', '셋.', '넷.'].map((text) =>
        service.synthesize({ voiceId: LOST, text }),
      ),
    );
    expect(provider.callCount('findVoices')).toBe(1);
    expect(provider.callCount('synthesize')).toBe(4);
  });

  it('refuses a voice neither side knows, as before', async () => {
    const { service, provider } = await lose();
    const unknown = voiceIdFor('family-1', 'key-2');
    expect(
      await codeOf(() => service.synthesize({ voiceId: unknown, text: TEXT })),
    ).toBe('VOICE_NOT_READY');
    expect(provider.callCount('synthesize')).toBe(0);
  });

  it('asks again when one answer of the provider went wrong', async () => {
    const { service, provider } = await lose();
    provider.failNext('findVoices', new ProviderError('RATE_LIMITED'));
    // Four sentences wait on the one lookup, and none of them fails for it.
    const audio = await Promise.all(
      ['하나.', '둘.', '셋.', '넷.'].map((text) =>
        service.synthesize({ voiceId: LOST, text }),
      ),
    );
    expect(audio).toHaveLength(4);
    expect(provider.callCount('findVoices')).toBe(2);
    expect(provider.callCount('synthesize')).toBe(4);
  });

  it('does not ask again about an answer that cannot change', async () => {
    const { service, provider } = await lose();
    provider.failNext('findVoices', new ProviderError('AUTH_FAILED'));
    expect(
      await codeOf(() => service.synthesize({ voiceId: LOST, text: TEXT })),
    ).toBe('AUTH_FAILED');
    expect(provider.callCount('findVoices')).toBe(1);
  });

  it('fails with the reason when the provider cannot be asked', async () => {
    const { service, provider, db } = await lose();
    provider.failNext(
      'findVoices',
      new ProviderError('RATE_LIMITED'),
      LOOKUP_RETRIES + 1,
    );
    expect(
      await codeOf(() => service.synthesize({ voiceId: LOST, text: TEXT })),
    ).toBe('RATE_LIMITED');
    expect(provider.callCount('findVoices')).toBe(LOOKUP_RETRIES + 1);
    expect(provider.callCount('synthesize')).toBe(0);
    expect(new VoiceRepository(db).get(LOST)).toBeNull();

    // Nothing was remembered: the next request asks again.
    expect(
      (await service.synthesize({ voiceId: LOST, text: TEXT })).cached,
    ).toBe(false);
  });

  it('does not ask the provider about a voice it has on record', async () => {
    const { service, provider } = setup();
    await service.synthesize({ voiceId: VOICE, text: TEXT });
    expect(provider.callCount('findVoices')).toBe(0);
  });

  it('cannot tell, on a host that forgets its records, with a provider that keeps none', async () => {
    const { service, provider } = setup({
      db: openDatabase(IN_MEMORY),
      recordsDurable: false,
    });
    // Not "the voice is not ready": the provider of other days may hold it.
    expect(
      await codeOf(() => service.synthesize({ voiceId: LOST, text: TEXT })),
    ).toBe('UNAVAILABLE');
    expect(provider.callCount('synthesize')).toBe(0);
  });
});

describe('SentenceAudioService while a sentence waits to be tried again', () => {
  /** Fails the first reading of one text, and notes the order of every call. */
  class FailsOnce extends MockVoiceProvider {
    readonly order: string[] = [];
    private failed = false;

    constructor(
      private readonly text: string,
      private readonly failure: ProviderError,
    ) {
      super();
    }

    override async synthesize(
      input: SynthesizeInput,
    ): Promise<SynthesizedAudio> {
      this.order.push(input.text);
      if (input.text === this.text && !this.failed) {
        this.failed = true;
        throw this.failure;
      }
      return super.synthesize(input);
    }
  }

  it('lets the next sentence through instead of holding its place', async () => {
    const provider = new FailsOnce('하나.', new ProviderError('UNAVAILABLE'));
    const { service } = setup({ provider, concurrency: 1, retryBaseMs: 40 });
    await Promise.all(
      ['하나.', '둘.'].map((text) =>
        service.synthesize({ voiceId: VOICE, text }),
      ),
    );
    // With one place only, the second sentence used to wait out the first one's pause.
    expect(provider.order).toEqual(['하나.', '둘.', '하나.']);
  });

  it('waits as long as the provider asked', async () => {
    const provider = new FailsOnce(
      '하나.',
      new ProviderError('RATE_LIMITED', true, 80),
    );
    const { service } = setup({ provider });
    const startedAt = performance.now();
    await service.synthesize({ voiceId: VOICE, text: '하나.' });
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(70);
    expect(provider.order).toEqual(['하나.', '하나.']);
  });
});
