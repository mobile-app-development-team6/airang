import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AudioCache } from '../audio/audio-cache.js';
import { LocalAudioStorage } from '../audio/audio-storage.js';
import { toneWav } from '../audio/wav.js';
import { IN_MEMORY, openDatabase } from '../database/database.js';
import type { Database } from '../database/database.js';
import { DisabledVoiceProvider } from '../provider/disabled-voice-provider.js';
import { MockVoiceProvider } from '../provider/mock-voice-provider.js';
import { ProviderError } from '../provider/voice-provider.js';
import type {
  CloneVoiceInput,
  VoiceProvider,
} from '../provider/voice-provider.js';
import { parseRegisterVoice } from './voice-request.js';
import { VoicesService } from './voices.service.js';

/** A mock whose voice creation waits until the test lets it through. */
class GatedProvider extends MockVoiceProvider {
  started = 0;
  private release: () => void = () => undefined;
  private readonly gate = new Promise<void>((resolve) => {
    this.release = resolve;
  });

  open(): void {
    this.release();
  }

  override async cloneVoice(input: CloneVoiceInput) {
    this.started += 1;
    await this.gate;
    return super.cloneVoice(input);
  }
}

const audioDirectory = mkdtempSync(join(tmpdir(), 'airang-ai-voice-audio-'));
afterAll(() => rmSync(audioDirectory, { recursive: true, force: true }));

interface Options {
  db?: Database;
  provider?: VoiceProvider;
  minSeconds?: number;
  maxSeconds?: number;
  waitMs?: number;
}

function setup<P extends VoiceProvider = MockVoiceProvider>(
  options: Options & { provider?: P } = {},
) {
  const db = options.db ?? openDatabase(IN_MEMORY);
  const provider = (options.provider ?? new MockVoiceProvider()) as P;
  const values: Record<string, number> = {
    VOICE_SAMPLE_MIN_SECONDS: options.minSeconds ?? 1,
    VOICE_SAMPLE_MAX_SECONDS: options.maxSeconds ?? 10,
    VOICE_REGISTER_WAIT_MS: options.waitMs ?? 1000,
  };
  const config = {
    getOrThrow: (name: string) => values[name],
  } as unknown as ConfigService;
  const storage = new LocalAudioStorage(audioDirectory);
  const audio = new AudioCache(db, storage);
  const service = new VoicesService(db, provider, config, audio);
  service.onModuleInit();
  return { db, provider, service, audio, storage };
}

const request = (overrides: Record<string, unknown> = {}, pitch = 200) =>
  parseRegisterVoice(
    {
      familyId: 'family-1',
      sampleMediaId: 'media-1',
      idempotencyKey: 'key-1',
      sampleBase64: toneWav(2000, pitch).toString('base64'),
      sampleContentType: 'audio/wav',
      ...overrides,
    },
    undefined,
  );

async function errorOf(
  run: () => unknown,
): Promise<{ status: number; code: string }> {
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

const rowCount = (db: Database) =>
  (db.prepare('SELECT count(*) AS n FROM voices').get() as { n: number }).n;

describe('VoicesService.register', () => {
  it('creates a voice and reports it ready', async () => {
    const { service, provider } = setup();
    const view = await service.register(request());
    expect(view).toEqual({ voiceId: view.voiceId, status: 'ready' });
    expect(view.voiceId).toMatch(/^v_[0-9a-f]{32}$/);
    expect(provider.callCount('cloneVoice')).toBe(1);
    expect(service.get(view.voiceId)).toEqual(view);
  });

  it('shows the provider an opaque label and never its own voice id to the caller', async () => {
    const { service, provider, db } = setup();
    const view = await service.register(request());
    expect(provider.calls[0].label).toBe(`airang-${view.voiceId}`);
    expect(provider.calls[0].label).not.toContain('family-1');
    const row = db.prepare('SELECT provider_voice_id FROM voices').get() as {
      provider_voice_id: string;
    };
    expect(JSON.stringify(view)).not.toContain(row.provider_voice_id);
  });

  it('answers a repeated request with the same voice without calling the provider again', async () => {
    const { service, provider } = setup();
    const first = await service.register(request());
    const second = await service.register(request());
    expect(second).toEqual(first);
    expect(provider.callCount('cloneVoice')).toBe(1);
  });

  it('rejects the same key with a different sample', async () => {
    const { service, provider } = setup();
    await service.register(request());
    expect(await errorOf(() => service.register(request({}, 300)))).toEqual({
      status: 409,
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
    expect(provider.callCount('cloneVoice')).toBe(1);
  });

  it('keeps the same key of two families apart', async () => {
    const { service } = setup();
    const first = await service.register(request());
    const second = await service.register(request({ familyId: 'family-2' }));
    expect(second.status).toBe('ready');
    expect(second.voiceId).not.toBe(first.voiceId);
  });

  it('reports a provider failure and tries again on the same key', async () => {
    const { service, provider } = setup();
    provider.failNext('cloneVoice', new ProviderError('RATE_LIMITED'));

    const failed = await service.register(request());
    expect(failed).toEqual({
      voiceId: failed.voiceId,
      status: 'failed',
      errorCode: 'RATE_LIMITED',
    });

    const retried = await service.register(request());
    expect(retried).toEqual({ voiceId: failed.voiceId, status: 'ready' });
    expect(provider.callCount('cloneVoice')).toBe(2);
  });

  it('answers pending when the provider is slow, then ready once it finishes', async () => {
    const { service, provider } = setup({
      provider: new GatedProvider(),
      waitMs: 20,
    });
    const pending = await service.register(request());
    expect(pending.status).toBe('pending');
    expect(service.get(pending.voiceId).status).toBe('pending');

    // The backend repeats the request after a timeout. It must not start a second creation.
    const repeated = await service.register(request());
    expect(repeated).toEqual(pending);
    expect(provider.started).toBe(1);

    provider.open();
    await vi.waitFor(() =>
      expect(service.get(pending.voiceId).status).toBe('ready'),
    );
    expect(provider.callCount('cloneVoice')).toBe(1);
  });

  it('starts one creation for two identical requests sent at once', async () => {
    const { service, provider } = setup();
    const [first, second] = await Promise.all([
      service.register(request()),
      service.register(request()),
    ]);
    expect(second.voiceId).toBe(first.voiceId);
    expect(provider.callCount('cloneVoice')).toBe(1);
  });

  it.each([
    ['not WAV', Buffer.alloc(64, 1), 'INVALID_SAMPLE'],
    ['shorter than the minimum', toneWav(900, 200), 'SAMPLE_TOO_SHORT'],
    ['longer than the maximum', toneWav(10100, 200), 'SAMPLE_TOO_LONG'],
  ])(
    'rejects a sample that is %s and stores nothing',
    async (_label, sample, code) => {
      const { service, provider, db } = setup();
      const bad = request({ sampleBase64: sample.toString('base64') });
      expect(await errorOf(() => service.register(bad))).toEqual({
        status: 400,
        code,
      });
      expect(provider.callCount('cloneVoice')).toBe(0);
      expect(rowCount(db)).toBe(0);
    },
  );

  it('accepts a sample exactly at the limits', async () => {
    const { service } = setup();
    const at = (ms: number, key: string) =>
      service.register(
        request({
          idempotencyKey: key,
          sampleBase64: toneWav(ms, 200).toString('base64'),
        }),
      );
    expect((await at(1000, 'min')).status).toBe('ready');
    expect((await at(10000, 'max')).status).toBe('ready');
  });

  it('refuses to register without a provider and stores nothing', async () => {
    const { service, db } = setup({ provider: new DisabledVoiceProvider() });
    expect(await errorOf(() => service.register(request()))).toEqual({
      status: 503,
      code: 'PROVIDER_DISABLED',
    });
    expect(rowCount(db)).toBe(0);
  });

  it('does not keep the sample in the database', async () => {
    const { service, db } = setup();
    const input = request();
    await service.register(input);
    const stored = JSON.stringify(db.prepare('SELECT * FROM voices').all());
    expect(stored).not.toContain(input.sample.toString('base64').slice(0, 64));
    expect(stored).not.toContain('media-1');
  });
});

describe('VoicesService.get', () => {
  it('answers 404 for an unknown voice', async () => {
    const { service } = setup();
    expect(await errorOf(() => service.get('v_missing'))).toEqual({
      status: 404,
      code: 'VOICE_NOT_FOUND',
    });
  });
});

describe('VoicesService.delete', () => {
  it('deletes the voice at the provider before reporting it deleted', async () => {
    const { service, provider, db } = setup();
    const { voiceId } = await service.register(request());
    const { provider_voice_id: providerVoiceId } = db
      .prepare('SELECT provider_voice_id FROM voices')
      .get() as { provider_voice_id: string };

    await service.delete(voiceId);

    expect(provider.calls.at(-1)).toEqual({
      operation: 'deleteVoice',
      providerVoiceId,
    });
    expect(service.get(voiceId)).toEqual({ voiceId, status: 'deleted' });
    expect(db.prepare('SELECT provider_voice_id FROM voices').get()).toEqual({
      provider_voice_id: null,
    });
  });

  it('removes the audio made with the voice, and only that voice', async () => {
    const { service, audio, storage } = setup();
    const mine = await service.register(request());
    const other = await service.register(request({ familyId: 'family-2' }));
    const clip = (voiceId: string, key: string) =>
      audio.put(
        {
          cacheKey: key.repeat(64),
          voiceId,
          fileName: `${key.repeat(64)}.wav`,
          contentType: 'audio/wav',
          durationMs: 300,
        },
        toneWav(300, 200),
      );
    clip(mine.voiceId, 'a');
    clip(mine.voiceId, 'b');
    clip(other.voiceId, 'c');

    await service.delete(mine.voiceId);

    expect(audio.get('a'.repeat(64))).toBeNull();
    expect(storage.exists(`${'b'.repeat(64)}.wav`)).toBe(false);
    expect(audio.get('c'.repeat(64))).not.toBeNull();
  });

  it('removes the audio even when the provider fails to delete the voice', async () => {
    const { service, provider, audio } = setup();
    const { voiceId } = await service.register(request());
    audio.put(
      {
        cacheKey: 'd'.repeat(64),
        voiceId,
        fileName: `${'d'.repeat(64)}.wav`,
        contentType: 'audio/wav',
        durationMs: 300,
      },
      toneWav(300, 200),
    );
    provider.failNext('deleteVoice', new ProviderError('UNAVAILABLE'));
    await errorOf(() => service.delete(voiceId));
    expect(audio.get('d'.repeat(64))).toBeNull();
  });

  it('can be repeated without calling the provider again', async () => {
    const { service, provider } = setup();
    const { voiceId } = await service.register(request());
    await service.delete(voiceId);
    await service.delete(voiceId);
    expect(provider.callCount('deleteVoice')).toBe(1);
  });

  it('answers 404 for an unknown voice', async () => {
    const { service } = setup();
    expect(await errorOf(() => service.delete('v_missing'))).toEqual({
      status: 404,
      code: 'VOICE_NOT_FOUND',
    });
  });

  it('refuses the request key of a deleted voice', async () => {
    const { service, provider } = setup();
    const { voiceId } = await service.register(request());
    await service.delete(voiceId);
    expect(await errorOf(() => service.register(request()))).toEqual({
      status: 409,
      code: 'REGISTRATION_CANCELLED',
    });
    expect(provider.callCount('cloneVoice')).toBe(1);
  });

  it('answers 503 when the provider fails, blocks the voice, and succeeds on retry', async () => {
    const { service, provider } = setup();
    const { voiceId } = await service.register(request());
    provider.failNext('deleteVoice', new ProviderError('UNAVAILABLE'));

    expect(await errorOf(() => service.delete(voiceId))).toEqual({
      status: 503,
      code: 'VOICE_DELETE_FAILED',
    });
    // Not deleted yet, but it must no longer look usable.
    expect(service.get(voiceId)).toEqual({
      voiceId,
      status: 'failed',
      errorCode: 'DELETION_PENDING',
    });
    expect(await errorOf(() => service.register(request()))).toMatchObject({
      status: 409,
    });

    await service.delete(voiceId);
    expect(service.get(voiceId).status).toBe('deleted');
    expect(provider.callCount('deleteVoice')).toBe(2);
  });

  it('waits for a running creation and deletes the voice it made', async () => {
    const { service, provider } = setup({
      provider: new GatedProvider(),
      waitMs: 20,
    });
    const { voiceId } = await service.register(request());

    const deletion = service.delete(voiceId);
    await vi.waitFor(() =>
      expect(service.get(voiceId).errorCode).toBe('DELETION_PENDING'),
    );
    expect(provider.callCount('deleteVoice')).toBe(0);

    provider.open();
    await deletion;
    expect(service.get(voiceId).status).toBe('deleted');
    expect(provider.callCount('cloneVoice')).toBe(1);
    expect(provider.callCount('deleteVoice')).toBe(1);
  });

  it('deletes a failed registration without calling the provider', async () => {
    const { service, provider } = setup();
    provider.failNext('cloneVoice', new ProviderError('UNAVAILABLE'));
    const { voiceId } = await service.register(request());
    await service.delete(voiceId);
    expect(service.get(voiceId).status).toBe('deleted');
    expect(provider.callCount('deleteVoice')).toBe(0);
  });

  it('does not claim deletion of a voice another provider made', async () => {
    const { service, provider, db } = setup();
    db.prepare(
      `INSERT INTO voices VALUES ('v_real','family-1','key-9','print','ready','elevenlabs','ext_1',NULL,'t','t')`,
    ).run();
    expect(await errorOf(() => service.delete('v_real'))).toEqual({
      status: 503,
      code: 'VOICE_DELETE_FAILED',
    });
    expect(provider.callCount('deleteVoice')).toBe(0);
    expect(service.get('v_real').status).toBe('failed');
  });

  it('drops a mock voice even after the provider was switched', async () => {
    const db = openDatabase(IN_MEMORY);
    const { voiceId } = await setup({ db }).service.register(request());
    const { service } = setup({ db, provider: new DisabledVoiceProvider() });
    await service.delete(voiceId);
    expect(service.get(voiceId).status).toBe('deleted');
  });
});

describe('VoicesService.cancel', () => {
  it('deletes the voice registered with that key', async () => {
    const { service, provider } = setup();
    const { voiceId } = await service.register(request());
    await service.cancel('family-1', 'key-1');
    expect(service.get(voiceId).status).toBe('deleted');
    expect(provider.callCount('deleteVoice')).toBe(1);
  });

  it('blocks a registration that arrives after its cancellation', async () => {
    const { service, provider } = setup();
    await service.cancel('family-1', 'key-1');
    expect(await errorOf(() => service.register(request()))).toEqual({
      status: 409,
      code: 'REGISTRATION_CANCELLED',
    });
    expect(provider.callCount('cloneVoice')).toBe(0);
  });

  it('can be repeated', async () => {
    const { service, provider, db } = setup();
    await service.register(request());
    await service.cancel('family-1', 'key-1');
    await service.cancel('family-1', 'key-1');
    await service.cancel('family-1', 'never-seen');
    await service.cancel('family-1', 'never-seen');
    expect(provider.callCount('deleteVoice')).toBe(1);
    expect(rowCount(db)).toBe(2);
  });

  it('leaves another family with the same key alone', async () => {
    const { service } = setup();
    const { voiceId } = await service.register(request());
    await service.cancel('family-2', 'key-1');
    expect(service.get(voiceId).status).toBe('ready');
  });

  it('passes on a provider failure so the caller retries', async () => {
    const { service, provider } = setup();
    await service.register(request());
    provider.failNext('deleteVoice', new ProviderError('TIMEOUT'));
    expect(await errorOf(() => service.cancel('family-1', 'key-1'))).toEqual({
      status: 503,
      code: 'VOICE_DELETE_FAILED',
    });
    await expect(service.cancel('family-1', 'key-1')).resolves.toBeUndefined();
  });
});

describe('VoicesService after a restart', () => {
  let directory: string;
  let path: string;
  const opened: Database[] = [];
  const open = () => {
    const db = openDatabase(path);
    opened.push(db);
    return db;
  };

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-voices-'));
    path = join(directory, 'ai.sqlite');
  });

  afterEach(() => {
    for (const db of opened.splice(0)) if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('still knows a ready voice and its request key', async () => {
    const before = setup({ db: open() });
    const view = await before.service.register(request());
    before.db.close();

    const after = setup({ db: open() });
    expect(after.service.get(view.voiceId)).toEqual(view);
    expect(await after.service.register(request())).toEqual(view);
    expect(after.provider.callCount('cloneVoice')).toBe(0);
  });

  it('fails a creation that was cut off and lets the same key try again', async () => {
    const before = setup({
      db: open(),
      provider: new GatedProvider(),
      waitMs: 20,
    });
    const pending = await before.service.register(request());
    expect(pending.status).toBe('pending');

    // The process dies here: the gate never opens.
    const after = setup({ db: open() });
    expect(after.service.get(pending.voiceId)).toEqual({
      voiceId: pending.voiceId,
      status: 'failed',
      errorCode: 'INTERRUPTED',
    });
    expect(await after.service.register(request())).toEqual({
      voiceId: pending.voiceId,
      status: 'ready',
    });
  });

  it('keeps a half-finished deletion blocked and finishes it on retry', async () => {
    const before = setup({ db: open() });
    const { voiceId } = await before.service.register(request());
    before.provider.failNext('deleteVoice', new ProviderError('UNAVAILABLE'));
    await errorOf(() => before.service.delete(voiceId));
    before.db.close();

    const after = setup({ db: open() });
    expect(after.service.get(voiceId).errorCode).toBe('DELETION_PENDING');
    await after.service.delete(voiceId);
    expect(after.service.get(voiceId).status).toBe('deleted');
  });
});
