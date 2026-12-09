import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AudioCache } from '../audio/audio-cache.js';
import { LocalAudioStorage } from '../audio/audio-storage.js';
import { AudioUrlSigner } from '../audio/audio-url.js';
import { SentenceAudioService } from '../audio/sentence-audio.service.js';
import { IN_MEMORY, openDatabase } from '../database/database.js';
import type { Database } from '../database/database.js';
import { DisabledVoiceProvider } from '../provider/disabled-voice-provider.js';
import { MockVoiceProvider } from '../provider/mock-voice-provider.js';
import { ProviderError } from '../provider/voice-provider.js';
import type {
  SynthesizedAudio,
  SynthesizeInput,
  VoiceProvider,
} from '../provider/voice-provider.js';
import { VoiceRepository } from '../voices/voice.repository.js';
import type { VoiceStatus } from '../voices/voice.repository.js';
import { parseCreateStoryJob } from './story-job-request.js';
import { StoryJobsService } from './story-jobs.service.js';

/** A mock whose synthesis waits until the test lets it through. */
class GatedProvider extends MockVoiceProvider {
  readonly order: string[] = [];
  private readonly gates: Array<() => void> = [];

  /** Lets the oldest waiting synthesis finish. */
  release(): void {
    this.gates.shift()?.();
  }

  override async synthesize(input: SynthesizeInput): Promise<SynthesizedAudio> {
    this.order.push(input.text);
    await new Promise<void>((resolve) => this.gates.push(resolve));
    return super.synthesize(input);
  }
}

const KEY = 'unit-test-key-0001';
const MOM = 'v_mom';
const DAD = 'v_dad';

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'airang-ai-jobs-'));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function addVoice(
  db: Database,
  voiceId: string,
  status: VoiceStatus = 'ready',
  digit = '1',
) {
  new VoiceRepository(db).insert({
    voiceId,
    familyId: 'family-1',
    requestKey: `key-${voiceId}`,
    fingerprint: 'print',
    status,
    provider: 'mock',
    providerVoiceId: `mock_${digit.repeat(32)}`,
  });
}

function setup<P extends VoiceProvider = MockVoiceProvider>(
  options: {
    provider?: P;
    db?: Database;
    waitMs?: number;
    audioBaseUrl?: string;
    allowLocalAudioLinks?: boolean;
  } = {},
) {
  const fresh = !options.db;
  const db = options.db ?? openDatabase(IN_MEMORY);
  const provider = (options.provider ?? new MockVoiceProvider()) as P;
  const values: Record<string, number | boolean> = {
    TTS_CONCURRENCY: 3,
    TTS_RETRY_BASE_MS: 0,
    JOB_SUBMIT_WAIT_MS: options.waitMs ?? 1000,
    ALLOW_LOCAL_AUDIO_LINKS: options.allowLocalAudioLinks ?? false,
  };
  const config = {
    getOrThrow: (name: string) => values[name],
  } as unknown as ConfigService;
  const cache = new AudioCache(db, new LocalAudioStorage(directory));
  const service = new StoryJobsService(
    db,
    provider,
    new SentenceAudioService(db, provider, cache, config),
    cache,
    new AudioUrlSigner(
      options.audioBaseUrl ?? 'https://audio.example.test/v1',
      KEY,
      300,
    ),
    config,
  );
  service.onModuleInit();
  if (fresh) {
    addVoice(db, MOM, 'ready', '1');
    addVoice(db, DAD, 'ready', '2');
  }
  return { db, provider, cache, service };
}

/** A short story: the narrator reads s1 and s3, the tiger reads s2 and s4. */
const story = (tiger = DAD) => [
  { sentenceId: 's1', text: '호랑이가 나타났어요.', voiceId: MOM },
  { sentenceId: 's2', text: '떡 하나 주면 안 잡아먹지!', voiceId: tiger },
  { sentenceId: 's3', text: '어머니는 떡을 주었어요.', voiceId: MOM },
  { sentenceId: 's4', text: '하나 더 다오!', voiceId: tiger },
];

const request = (key = 'attempt-1', overrides: Record<string, unknown> = {}) =>
  parseCreateStoryJob(
    {
      familyId: 'family-1',
      storyId: 'haedal',
      idempotencyKey: key,
      sentences: story(),
      ...overrides,
    },
    undefined,
  );

async function errorOf(run: () => unknown) {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const http = error as HttpException;
    return {
      status: http.getStatus(),
      code: (http.getResponse() as { code: string }).code,
    };
  }
  throw new Error('expected the service to reject');
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const statuses = (view: { sentences: Array<{ status: string }> }) =>
  view.sentences.map((sentence) => sentence.status);

describe('StoryJobsService.create', () => {
  it('generates every sentence and answers with links that expire', async () => {
    const { service, provider } = setup();
    const job = await service.create(request());

    expect(job.jobId).toMatch(/^j_[0-9a-f]{32}$/);
    expect(job.status).toBe('completed');
    expect(job.sentences.map((s) => s.sentenceId)).toEqual([
      's1',
      's2',
      's3',
      's4',
    ]);
    for (const sentence of job.sentences) {
      expect(sentence).toEqual({
        sentenceId: sentence.sentenceId,
        status: 'completed',
        audioUrl: expect.stringMatching(
          /^https:\/\/audio\.example\.test\/v1\/audio\/[0-9a-f]{64}\.wav\?expires=\d+&signature=[\w-]+$/,
        ),
        expiresAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
        durationMs: expect.any(Number),
      });
      expect(Date.parse(sentence.expiresAt ?? '')).toBeGreaterThan(Date.now());
    }
    expect(provider.callCount('synthesize')).toBe(4);
    expect(service.get(job.jobId)).toMatchObject({ status: 'completed' });
  });

  it('reports the real length of each clip', async () => {
    const { service } = setup();
    const job = await service.create(request());
    // The mock speaks 90ms per character.
    expect(job.sentences.map((s) => s.durationMs)).toEqual(
      story().map((s) => Math.max(300, s.text.length * 90)),
    );
  });

  it('answers a repeated request with the same job and no new provider calls', async () => {
    const { service, provider } = setup();
    const first = await service.create(request());
    const second = await service.create(request());
    expect(second.jobId).toBe(first.jobId);
    expect(statuses(second)).toEqual(statuses(first));
    expect(provider.callCount('synthesize')).toBe(4);
  });

  it('rejects the same key with different sentences', async () => {
    const { service } = setup();
    await service.create(request());
    const changed = request('attempt-1', { sentences: story().slice(0, 2) });
    expect(await errorOf(() => service.create(changed))).toEqual({
      status: 409,
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('keeps the same key of two families apart', async () => {
    const { service } = setup();
    const first = await service.create(request());
    const second = await service.create(
      request('attempt-1', { familyId: 'family-2' }),
    );
    expect(second.jobId).not.toBe(first.jobId);
  });

  it('makes no provider call for a story that was already generated', async () => {
    const { service, provider } = setup();
    await service.create(request('attempt-1'));
    const again = await service.create(request('attempt-2'));
    expect(again.status).toBe('completed');
    expect(provider.callCount('synthesize')).toBe(4);
  });

  it('generates only the lines of the role whose voice changed', async () => {
    const { service, provider } = setup();
    await service.create(request('attempt-1'));
    const before = provider.calls.length;

    // The tiger is now read by mom instead of dad.
    const recast = await service.create(
      request('attempt-2', { sentences: story(MOM) }),
    );
    expect(recast.status).toBe('completed');
    expect(provider.calls.slice(before).map((call) => call.text)).toEqual([
      '떡 하나 주면 안 잡아먹지!',
      '하나 더 다오!',
    ]);
  });

  it('answers completed at once when everything is cached, even without waiting', async () => {
    const { service } = setup({ waitMs: 0 });
    await service.create(request('attempt-1'));
    const again = await service.create(request('attempt-2'));
    expect(again.status).toBe('completed');
  });

  it('refuses to start without a provider and stores nothing', async () => {
    const { service, db } = setup({ provider: new DisabledVoiceProvider() });
    expect(await errorOf(() => service.create(request()))).toEqual({
      status: 503,
      code: 'PROVIDER_DISABLED',
    });
    expect(db.prepare('SELECT count(*) AS n FROM story_jobs').get()).toEqual({
      n: 0,
    });
  });

  it('does not store the sentence text', async () => {
    const { service, db } = setup();
    await service.create(request());
    const stored = JSON.stringify([
      db.prepare('SELECT * FROM story_jobs').all(),
      db.prepare('SELECT * FROM story_job_sentences').all(),
    ]);
    expect(stored).not.toContain('호랑이');
    expect(stored).not.toContain('떡');
  });
});

describe('StoryJobsService and the audio address', () => {
  it('refuses a job before making anything when the backend would refuse the links', async () => {
    const { service, provider, db } = setup({
      audioBaseUrl: 'http://localhost:4000/v1',
    });
    try {
      await service.create(request());
      throw new Error('expected the service to reject');
    } catch (error) {
      const http = error as HttpException;
      expect(http.getStatus()).toBe(503);
      const body = http.getResponse() as { code: string; message: string };
      expect(body.code).toBe('AUDIO_ADDRESS_NOT_USABLE');
      expect(body.message).toContain('No sentence was made');
      expect(body.message).toContain(
        'AUDIO_PUBLIC_BASE_URL is http://localhost:4000',
      );
      expect(body.message).toContain('AI_AUDIO_HOSTS');
    }
    // Nothing was asked of the provider and nothing was stored: the same
    // request is refused again instead of finding a job.
    expect(provider.calls).toHaveLength(0);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM story_jobs').get(),
    ).toMatchObject({ n: 0 });
    expect(await errorOf(() => service.create(request()))).toEqual({
      status: 503,
      code: 'AUDIO_ADDRESS_NOT_USABLE',
    });
  });

  it('refuses an https address on another port as well', async () => {
    const { service, provider } = setup({
      audioBaseUrl: 'https://localhost:8443/v1',
    });
    expect(await errorOf(() => service.create(request()))).toEqual({
      status: 503,
      code: 'AUDIO_ADDRESS_NOT_USABLE',
    });
    expect(provider.calls).toHaveLength(0);
  });

  it('makes the story anyway when local links are allowed', async () => {
    const { service } = setup({
      audioBaseUrl: 'http://localhost:4000/v1',
      allowLocalAudioLinks: true,
    });
    const job = await service.create(request());
    expect(job.status).toBe('completed');
    expect(
      job.sentences[0].audioUrl?.startsWith('http://localhost:4000/v1/audio/'),
    ).toBe(true);
  });

  it('still answers for a job that was made before the address changed', async () => {
    const path = join(directory, 'address-change.sqlite');
    const first = openDatabase(path);
    addVoice(first, MOM, 'ready', '1');
    addVoice(first, DAD, 'ready', '2');
    const made = await setup({ db: first }).service.create(request());
    first.close();

    const second = openDatabase(path);
    const after = setup({
      db: second,
      audioBaseUrl: 'http://localhost:4000/v1',
    });
    expect((await after.service.create(request())).jobId).toBe(made.jobId);
    expect(after.provider.calls).toHaveLength(0);
    second.close();
  });
});

describe('StoryJobsService progress', () => {
  it('answers queued first, then running, then completed', async () => {
    const { service, provider } = setup({
      provider: new GatedProvider(),
      waitMs: 0,
    });
    const job = await service.create(request());
    expect(job.status).toBe('queued');
    expect(statuses(job)).toEqual(['pending', 'pending', 'pending', 'pending']);
    expect(job.sentences.every((s) => s.audioUrl === undefined)).toBe(true);

    provider.release();
    await tick();
    const running = service.get(job.jobId);
    expect(running.status).toBe('running');
    expect(statuses(running)).toEqual([
      'completed',
      'pending',
      'pending',
      'pending',
    ]);
    // A finished sentence can be played before the rest is ready.
    expect(running.sentences[0].audioUrl).toBeDefined();

    for (let left = 3; left > 0; left -= 1) {
      provider.release();
      await tick();
    }
    expect(service.get(job.jobId).status).toBe('completed');
  });

  it('generates in story order', async () => {
    const { service, provider } = setup({
      provider: new GatedProvider(),
      waitMs: 0,
    });
    const sentences = Array.from({ length: 7 }, (_, index) => ({
      sentenceId: `s${index}`,
      text: `문장 ${index}번이에요.`,
      voiceId: MOM,
    }));
    const job = await service.create(request('attempt-1', { sentences }));
    for (let left = sentences.length; left > 0; left -= 1) {
      provider.release();
      await tick();
    }
    expect(service.get(job.jobId).status).toBe('completed');
    expect(provider.order).toEqual(sentences.map((s) => s.text));
  });

  it('does not start a second run when the request is repeated mid-way', async () => {
    const { service, provider } = setup({
      provider: new GatedProvider(),
      waitMs: 0,
    });
    const first = await service.create(request());
    const repeated = await service.create(request());
    expect(repeated.jobId).toBe(first.jobId);
    for (let left = 4; left > 0; left -= 1) {
      provider.release();
      await tick();
    }
    expect(provider.callCount('synthesize')).toBe(4);
  });

  it('waits up to the configured time before answering', async () => {
    const { service, provider } = setup({
      provider: new GatedProvider(),
      waitMs: 30,
    });
    const started = Date.now();
    const job = await service.create(request());
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    expect(job.status).toBe('queued');
    for (let left = 4; left > 0; left -= 1) {
      provider.release();
      await tick();
    }
  });
});

describe('StoryJobsService failures', () => {
  it('keeps going when one sentence fails, and ends partial', async () => {
    const { service, provider } = setup();
    provider.failNext('synthesize', new ProviderError('AUTH_FAILED'));
    const job = await service.create(request());

    expect(job.status).toBe('partial');
    expect(job.sentences[0]).toEqual({
      sentenceId: 's1',
      status: 'failed',
      errorCode: 'AUTH_FAILED',
    });
    expect(statuses(job).slice(1)).toEqual([
      'completed',
      'completed',
      'completed',
    ]);
  });

  it('ends failed when every sentence fails', async () => {
    const { service, provider } = setup();
    provider.failNext('synthesize', new ProviderError('AUTH_FAILED'), 4);
    const job = await service.create(request());
    expect(job.status).toBe('failed');
    expect(job.sentences.every((s) => s.errorCode === 'AUTH_FAILED')).toBe(
      true,
    );
    expect(job.sentences.some((s) => 'audioUrl' in s)).toBe(false);
  });

  it('fails only the sentences whose voice is not ready', async () => {
    const { service, db } = setup();
    addVoice(db, 'v_grandma', 'pending', '3');
    const job = await service.create(
      request('attempt-1', {
        sentences: story('v_grandma'),
      }),
    );
    expect(job.status).toBe('partial');
    expect(job.sentences.map((s) => s.errorCode)).toEqual([
      undefined,
      'VOICE_NOT_READY',
      undefined,
      'VOICE_NOT_READY',
    ]);
  });

  it('fails a sentence with an unknown voice', async () => {
    const { service } = setup();
    const job = await service.create(
      request('attempt-1', {
        sentences: [{ sentenceId: 's1', text: '안녕.', voiceId: 'v_nobody' }],
      }),
    );
    expect(job).toMatchObject({
      status: 'failed',
      sentences: [{ status: 'failed', errorCode: 'VOICE_NOT_READY' }],
    });
  });

  it('lets a new request try the failed sentences again', async () => {
    const { service, provider } = setup();
    provider.failNext('synthesize', new ProviderError('AUTH_FAILED'));
    const first = await service.create(request('attempt-1'));
    expect(first.sentences[0].status).toBe('failed');

    // The same key repeats the recorded answer.
    expect((await service.create(request('attempt-1'))).status).toBe('partial');

    // The backend sends the failed sentence again under a new key.
    const retry = await service.create(
      request('attempt-2', { sentences: [story()[0]] }),
    );
    expect(retry.status).toBe('completed');
  });

  it('answers 404 for an unknown job', async () => {
    const { service } = setup();
    expect(await errorOf(() => service.get('j_missing'))).toEqual({
      status: 404,
      code: 'JOB_NOT_FOUND',
    });
  });

  it('withdraws the links of a voice that was deleted afterwards', async () => {
    const { service, cache } = setup();
    const job = await service.create(request());
    cache.purgeVoice(DAD);

    const after = service.get(job.jobId);
    expect(after.status).toBe('partial');
    expect(after.sentences[0].audioUrl).toBeDefined();
    expect(after.sentences[1]).toEqual({
      sentenceId: 's2',
      status: 'failed',
      errorCode: 'AUDIO_REMOVED',
    });
    expect(after.sentences[3].status).toBe('failed');
    // It stays failed on the next read too.
    expect(statuses(service.get(job.jobId))).toEqual(statuses(after));
  });
});

describe('StoryJobsService after a restart', () => {
  it('keeps finished sentences and fails the ones that were cut off', async () => {
    const path = join(directory, 'ai.sqlite');
    const first = openDatabase(path);
    addVoice(first, MOM, 'ready', '1');
    addVoice(first, DAD, 'ready', '2');
    const before = setup({
      db: first,
      provider: new GatedProvider(),
      waitMs: 0,
    });
    const job = await before.service.create(request());
    before.provider.release();
    await tick();
    expect(statuses(before.service.get(job.jobId))).toEqual([
      'completed',
      'pending',
      'pending',
      'pending',
    ]);

    // The process dies here: the other gates never open.
    const second = openDatabase(path);
    const after = setup({ db: second });
    const view = after.service.get(job.jobId);
    expect(view.status).toBe('partial');
    expect(view.sentences[0]).toMatchObject({
      status: 'completed',
      audioUrl: expect.any(String),
    });
    expect(view.sentences.slice(1).map((s) => s.errorCode)).toEqual([
      'INTERRUPTED',
      'INTERRUPTED',
      'INTERRUPTED',
    ]);

    // The same key still answers for the same job and generates nothing.
    expect((await after.service.create(request())).jobId).toBe(job.jobId);
    expect(after.provider.callCount('synthesize')).toBe(0);
    first.close();
    second.close();
  });
});
