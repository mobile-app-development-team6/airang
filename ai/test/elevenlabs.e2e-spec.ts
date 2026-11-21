import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { burstWav, readWavInfo, toneWav } from '../src/audio/wav.js';

const KEY = 'e2e-only-service-key-0001';
const VENDOR_KEY = 'e2e-only-elevenlabs-key-0001';
const SAMPLE_RATE = 24000;
const MS_PER_CHARACTER = 100;
// The real service once answered a 15-character sentence with this much sound.
const OVERSIZED_SECONDS = 28.4;

interface VendorCall {
  method: string;
  path: string;
  query: string;
  apiKey: string | undefined;
  contentType: string;
  body: Buffer;
}

interface JobBody {
  jobId: string;
  status: string;
  sentences: Array<{
    sentenceId: string;
    status: string;
    audioUrl?: string;
    durationMs?: number;
    errorCode?: string;
  }>;
}

/**
 * Stands in for api.elevenlabs.io on this machine. It answers the four routes
 * the provider uses, in the shapes the ElevenLabs reference documents and the
 * refusals the real service gave on 2026-11-16, and keeps what it was sent. It
 * makes no sound: a clip is silence whose length follows the text.
 */
class FakeElevenLabs {
  readonly calls: VendorCall[] = [];
  readonly voices = new Set<string>();
  /** The name each voice was made with, as the voice list shows it. */
  readonly names = new Map<string, string>();
  /** Refusals for the voice list, which is asked before most other calls. */
  readonly listFailures: Array<{ status: number; vendorCode: string }> = [];
  /** Answers to give before the normal one, first in first out. */
  readonly failures: Array<{
    status: number;
    vendorCode: string;
    code?: string;
    type?: string;
  }> = [];
  /** How many of the next clips come back far longer than their text. */
  oversized = 0;
  /** How many of the next clips stop after a few milliseconds. */
  cutShort = 0;
  /** Voices made so far. An id is never given twice, also after a deletion. */
  private made = 0;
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
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  of(method: string, start: string): VendorCall[] {
    return this.calls.filter(
      (call) => call.method === method && call.path.startsWith(start),
    );
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const url = new URL(req.url ?? '/', 'http://fake');
    this.calls.push({
      method: req.method ?? '',
      path: url.pathname,
      query: url.search,
      apiKey: req.headers['xi-api-key'] as string | undefined,
      contentType: req.headers['content-type'] ?? '',
      body: Buffer.concat(chunks),
    });
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const refuse = (
      status: number,
      vendorCode: string,
      code = vendorCode,
      type = 'invalid_request',
    ) =>
      send(status, {
        detail: {
          type,
          code,
          message: 'vendor text',
          status: vendorCode,
          request_id: 'fake-request',
        },
      });
    const noSuchVoice = (status: number, vendorCode: string) =>
      refuse(status, vendorCode, 'voice_not_found', 'not_found');

    if (req.headers['xi-api-key'] !== VENDOR_KEY) {
      return refuse(
        401,
        'invalid_api_key',
        'invalid_api_key',
        'authentication_error',
      );
    }
    if (req.method === 'GET' && url.pathname === '/v1/voices') {
      const refusal = this.listFailures.shift();
      if (refusal) return refuse(refusal.status, refusal.vendorCode);
      return send(200, {
        voices: [
          {
            voice_id: 'StockVoice0000000001',
            name: 'Stock',
            category: 'premade',
          },
          ...[...this.voices].map((id) => ({
            voice_id: id,
            name: this.names.get(id),
            category: 'cloned',
          })),
        ],
      });
    }
    const failure = this.failures.shift();
    if (failure) {
      return refuse(
        failure.status,
        failure.vendorCode,
        failure.code,
        failure.type,
      );
    }

    if (req.method === 'POST' && url.pathname === '/v1/voices/add') {
      this.made += 1;
      const voiceId = `FakeVoice${String(this.made).padStart(11, '0')}`;
      this.voices.add(voiceId);
      this.names.set(
        voiceId,
        /name="name"\r\n\r\n([^\r]*)\r\n/.exec(
          Buffer.concat(chunks).toString('latin1'),
        )?.[1] ?? '',
      );
      return send(200, { voice_id: voiceId, requires_verification: false });
    }
    const voiceId = url.pathname.split('/').pop() ?? '';
    if (req.method === 'DELETE' && url.pathname.startsWith('/v1/voices/')) {
      if (!this.voices.delete(voiceId)) {
        return noSuchVoice(400, 'voice_does_not_exist');
      }
      return send(200, { status: 'ok' });
    }
    if (
      req.method === 'POST' &&
      url.pathname.startsWith('/v1/text-to-speech/')
    ) {
      if (!this.voices.has(voiceId)) {
        return noSuchVoice(404, 'voice_not_found');
      }
      const { text } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        text: string;
      };
      let samples = Math.round(
        (text.length * MS_PER_CHARACTER * SAMPLE_RATE) / 1000,
      );
      if (this.oversized > 0) {
        this.oversized -= 1;
        samples = Math.round(OVERSIZED_SECONDS * SAMPLE_RATE);
      }
      if (this.cutShort > 0) {
        this.cutShort -= 1;
        samples = 200;
      }
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      return res.end(Buffer.alloc(samples * 2));
    }
    return refuse(404, 'not_found');
  }
}

describe('ElevenLabs provider behind the routes (e2e)', () => {
  let app: NestExpressApplication;
  let vendor: FakeElevenLabs;
  let directory: string;
  let mom: string;

  const api = (method: 'get' | 'post' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](`/v1/${path}`)
      .set('Authorization', `Bearer ${KEY}`);

  // In bursts, like syllables: a plain tone is refused before the vendor is asked.
  const sample = burstWav(1500, 220);

  const register = async (key: string) => {
    const created = await api('post', 'voices')
      .send({
        familyId: 'family-kim',
        sampleMediaId: `media-${key}`,
        idempotencyKey: key,
        sampleBase64: sample.toString('base64'),
        sampleContentType: 'audio/wav',
      })
      .expect(200);
    return created.body as { voiceId: string; status: string };
  };

  const voice = async (voiceId: string) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const read = await api('get', `voices/${voiceId}`).expect(200);
      const body = read.body as { status: string; errorCode?: string };
      if (body.status !== 'pending') return body;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('voice stayed pending');
  };

  const job = async (key: string, texts: string[]) => {
    const created = await api('post', 'story-jobs')
      .send({
        familyId: 'family-kim',
        storyId: 'lionmouse',
        idempotencyKey: key,
        sentences: texts.map((text, index) => ({
          sentenceId: `s${index + 1}`,
          text,
          voiceId: mom,
        })),
      })
      .expect(200);
    let body = created.body as JobBody;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (!body.sentences.some((s) => s.status === 'pending')) return body;
      await new Promise((resolve) => setTimeout(resolve, 50));
      body = (await api('get', `story-jobs/${body.jobId}`).expect(200))
        .body as JobBody;
    }
    throw new Error('job stayed pending');
  };

  beforeAll(async () => {
    vendor = new FakeElevenLabs();
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-e2e-elevenlabs-'));
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'elevenlabs';
    process.env.ELEVENLABS_API_KEY = VENDOR_KEY;
    process.env.ELEVENLABS_BASE_URL = await vendor.start();
    process.env.ELEVENLABS_MODEL = 'eleven_flash_v2_5';
    process.env.ELEVENLABS_TIMEOUT_MS = '5000';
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
    moduleRef.useLogger(false);
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await vendor.stop();
    rmSync(directory, { recursive: true, force: true });
  });

  it('reports a real provider', async () => {
    const status = await api('get', 'status').expect(200);
    expect(status.body).toMatchObject({
      voiceProvider: 'elevenlabs',
      simulated: false,
    });
    expect(JSON.stringify(status.body)).not.toContain(VENDOR_KEY);
  });

  it('says without a key that the voices are real', async () => {
    await request(app.getHttpServer())
      .get('/v1/health')
      .expect(200)
      .expect({ status: 'ok', service: 'airang-ai', simulated: false });
  });

  it('refuses a sample without speech before the vendor is asked', async () => {
    // A 61 second tone once came back from the real vendor as a ready voice.
    const refused = await api('post', 'voices')
      .send({
        familyId: 'family-kim',
        sampleMediaId: 'media-tone',
        idempotencyKey: 'voice-tone',
        sampleBase64: toneWav(1500, 220).toString('base64'),
        sampleContentType: 'audio/wav',
      })
      .expect(400);
    expect(refused.body).toEqual({
      statusCode: 400,
      code: 'SAMPLE_NOT_SPEECH',
      message: 'Sample is a steady sound, not speech',
    });
    expect(vendor.calls).toHaveLength(0);
  });

  it('uploads the sample under our own id and nothing about the family', async () => {
    const created = await register('voice-mom');
    mom = created.voiceId;
    expect(await voice(mom)).toMatchObject({ status: 'ready' });

    const [upload] = vendor.of('POST', '/v1/voices/add');
    expect(upload.apiKey).toBe(VENDOR_KEY);
    expect(upload.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(upload.body.includes(sample)).toBe(true);
    const text = upload.body.toString('latin1');
    expect(text).toContain(`name="name"\r\n\r\nairang-${mom}\r\n`);
    expect(text).toContain('name="files"; filename="sample.wav"');
    expect(text).toContain('Content-Type: audio/wav');
    expect(text).not.toContain('family-kim');
    expect(text).not.toContain('media-voice-mom');
  });

  it('reads a story in the cloned voice and serves it as WAV', async () => {
    const texts = ['사자가 낮잠을 자고 있었어요.', '누가 내 낮잠을 깨웠느냐!'];
    const body = await job('job-1', texts);
    expect(body.status).toBe('completed');

    const [voiceId] = [...vendor.voices];
    const sent = vendor.of('POST', '/v1/text-to-speech/');
    expect(sent).toHaveLength(2);
    for (const call of sent) {
      expect(call.path).toBe(`/v1/text-to-speech/${voiceId}`);
      expect(call.query).toBe('?output_format=pcm_24000');
      expect(call.apiKey).toBe(VENDOR_KEY);
      expect(call.contentType).toBe('application/json');
    }
    expect(
      sent.map((call) => JSON.parse(call.body.toString('utf8')) as unknown),
    ).toEqual(
      expect.arrayContaining(
        texts.map((text) => ({ text, model_id: 'eleven_flash_v2_5' })),
      ),
    );

    const first = body.sentences[0];
    expect(first.durationMs).toBe(texts[0].length * MS_PER_CHARACTER);
    const url = new URL(first.audioUrl ?? '');
    const audio = await request(app.getHttpServer())
      .get(url.pathname + url.search)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Content-Type', /audio\/wav/);
    expect(readWavInfo(audio.body as Buffer)).toMatchObject({
      sampleRate: SAMPLE_RATE,
      channels: 1,
      bitsPerSample: 16,
      durationMs: first.durationMs,
    });
  });

  it('does not pay twice for a sentence it already has', async () => {
    const before = vendor.of('POST', '/v1/text-to-speech/').length;
    const body = await job('job-2', ['사자가 낮잠을 자고 있었어요.']);
    expect(body.status).toBe('completed');
    expect(vendor.of('POST', '/v1/text-to-speech/')).toHaveLength(before);
  });

  it('tries again when the vendor is busy', async () => {
    const before = vendor.of('POST', '/v1/text-to-speech/').length;
    vendor.failures.push({ status: 429, vendorCode: 'system_busy' });
    const body = await job('job-3', ['생쥐가 쪼르르 달려왔어요.']);
    expect(body.sentences[0].status).toBe('completed');
    expect(vendor.of('POST', '/v1/text-to-speech/')).toHaveLength(before + 2);
  });

  it('asks again when a clip is far too long for its sentence', async () => {
    const before = vendor.of('POST', '/v1/text-to-speech/').length;
    vendor.oversized = 1;
    const text = '어흥! 누가 나 좀 도와줘!';
    const body = await job('job-long', [text]);
    expect(body.sentences[0]).toMatchObject({
      status: 'completed',
      durationMs: text.length * MS_PER_CHARACTER,
    });
    expect(vendor.of('POST', '/v1/text-to-speech/')).toHaveLength(before + 2);
  });

  it('gives up on a sentence whose clip keeps coming back too long', async () => {
    const before = vendor.of('POST', '/v1/text-to-speech/').length;
    vendor.oversized = 4;
    const body = await job('job-long-2', ['영차, 영차. 거의 다 됐어요.']);
    expect(body.sentences[0]).toMatchObject({
      status: 'failed',
      errorCode: 'UNAVAILABLE',
    });
    expect(body.sentences[0].audioUrl).toBeUndefined();
    // The first try and three more, each one paid for.
    expect(vendor.of('POST', '/v1/text-to-speech/')).toHaveLength(before + 4);
    expect(vendor.oversized).toBe(0);
  });

  it('asks again when a clip stops after a few milliseconds', async () => {
    const before = vendor.of('POST', '/v1/text-to-speech/').length;
    vendor.cutShort = 1;
    const text = '생쥐가 그물을 갉기 시작했어요.';
    const body = await job('job-short', [text]);
    // Eight milliseconds used to be stored and handed out as the sentence.
    expect(body.sentences[0]).toMatchObject({
      status: 'completed',
      durationMs: text.length * MS_PER_CHARACTER,
    });
    expect(vendor.of('POST', '/v1/text-to-speech/')).toHaveLength(before + 2);
  });

  it('gives up on a sentence whose clip keeps coming back cut short', async () => {
    vendor.cutShort = 4;
    const body = await job('job-short-2', ['고마워, 작은 친구야.']);
    expect(body.sentences[0]).toMatchObject({
      status: 'failed',
      errorCode: 'UNAVAILABLE',
    });
    expect(body.sentences[0].audioUrl).toBeUndefined();
    expect(vendor.cutShort).toBe(0);
  });

  it('stops at once when the plan has no credits left', async () => {
    const before = vendor.of('POST', '/v1/text-to-speech/').length;
    vendor.failures.push({ status: 401, vendorCode: 'quota_exceeded' });
    const body = await job('job-4', ['그물이 툭 끊어졌어요.']);
    expect(body.sentences[0]).toMatchObject({
      status: 'failed',
      errorCode: 'QUOTA_EXCEEDED',
    });
    expect(vendor.of('POST', '/v1/text-to-speech/')).toHaveLength(before + 1);
    expect(JSON.stringify(body)).not.toContain('vendor text');
  });

  it('marks a voice failed when the vendor refuses the key', async () => {
    vendor.failures.push({
      status: 401,
      vendorCode: 'invalid_api_key',
      type: 'authentication_error',
    });
    const created = await register('voice-refused');
    const view = await voice(created.voiceId);
    expect(view).toMatchObject({ status: 'failed', errorCode: 'AUTH_FAILED' });
    expect(JSON.stringify(view)).not.toContain('vendor text');
    expect(vendor.voices.size).toBe(1);
  });

  it('marks a voice failed with a plan limit when the plan cannot clone', async () => {
    vendor.failures.push({
      status: 400,
      vendorCode: 'can_not_use_instant_voice_cloning',
      code: 'paid_plan_required',
      type: 'payment_required',
    });
    const created = await register('voice-free-plan');
    const view = await voice(created.voiceId);
    expect(view).toMatchObject({
      status: 'failed',
      errorCode: 'QUOTA_EXCEEDED',
    });
    expect(JSON.stringify(view)).not.toContain('vendor text');
    expect(vendor.voices.size).toBe(1);
  });

  it('deletes the voice at the vendor, and again without an error', async () => {
    const [voiceId] = [...vendor.voices];
    await api('delete', `voices/${mom}`).expect(200);
    expect(vendor.of('DELETE', '/v1/voices/').map((c) => c.path)).toEqual([
      `/v1/voices/${voiceId}`,
    ]);
    expect(vendor.voices.size).toBe(0);
    await api('delete', `voices/${mom}`).expect(200);
    expect(vendor.of('DELETE', '/v1/voices/')).toHaveLength(1);
  });

  it('does not confirm a deletion the vendor did not make', async () => {
    const created = await register('voice-stuck');
    expect(await voice(created.voiceId)).toMatchObject({ status: 'ready' });
    vendor.failures.push({ status: 500, vendorCode: 'internal_error' });
    await api('delete', `voices/${created.voiceId}`).expect(503);
    expect(vendor.voices.size).toBe(1);

    await api('delete', `voices/${created.voiceId}`).expect(200);
    expect(vendor.voices.size).toBe(0);
  });
});

// What a host that wipes the disk does: every start finds the voices still at
// the vendor and an empty database here.
describe('ElevenLabs voices after the service lost its database (e2e)', () => {
  let vendor: FakeElevenLabs;
  let directory: string;
  let app: NestExpressApplication | undefined;
  let starts = 0;

  // In bursts, like syllables: a plain tone is refused before the vendor is asked.
  const sample = burstWav(1500, 220);

  const api = (method: 'get' | 'post' | 'delete', path: string) =>
    request(app!.getHttpServer())
      [method](`/v1/${path}`)
      .set('Authorization', `Bearer ${KEY}`);

  /** Stops the service and starts it again with nothing on disk. */
  const restartEmpty = async () => {
    await app?.close();
    starts += 1;
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(directory, `audio-${starts}`);
    // The settings are read when the module is loaded, so load it afresh.
    vi.resetModules();
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/configure-app.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    moduleRef.useLogger(false);
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    vendor.calls.length = 0;
  };

  const registration = (key: string) => ({
    familyId: 'family-kim',
    sampleMediaId: `media-${key}`,
    idempotencyKey: key,
    sampleBase64: sample.toString('base64'),
    sampleContentType: 'audio/wav',
  });

  /** Registers a voice and waits until it is ready or failed. */
  const register = async (key: string) => {
    const created = await api('post', 'voices')
      .send(registration(key))
      .expect(200);
    let body = created.body as { voiceId: string; status: string };
    for (
      let attempt = 0;
      body.status === 'pending' && attempt < 50;
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      body = (await api('get', `voices/${body.voiceId}`).expect(200)).body as {
        voiceId: string;
        status: string;
      };
    }
    return body;
  };

  const vendorIdOf = (voiceId: string) =>
    [...vendor.names].find(([, name]) => name === `airang-${voiceId}`)?.[0];

  beforeAll(async () => {
    vendor = new FakeElevenLabs();
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-e2e-lost-'));
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'elevenlabs';
    process.env.ELEVENLABS_API_KEY = VENDOR_KEY;
    process.env.ELEVENLABS_BASE_URL = await vendor.start();
    process.env.ELEVENLABS_MODEL = 'eleven_flash_v2_5';
    process.env.ELEVENLABS_TIMEOUT_MS = '5000';
    process.env.AUDIO_PUBLIC_BASE_URL = 'https://audio.example.test/v1';
    process.env.VOICE_SAMPLE_MIN_SECONDS = '1';
    process.env.TTS_RETRY_BASE_MS = '0';
  });

  beforeEach(restartEmpty);

  afterAll(async () => {
    await app?.close();
    await vendor.stop();
    rmSync(directory, { recursive: true, force: true });
  });

  it('asks the vendor before making a voice, and makes it when there is none', async () => {
    const created = await register('voice-first');
    expect(created.status).toBe('ready');
    expect(vendor.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /v1/voices',
      'POST /v1/voices/add',
    ]);
    expect(vendor.calls[0].apiKey).toBe(VENDOR_KEY);
    expect(vendor.calls[0].query).toBe('');
    expect(vendor.calls[0].body).toHaveLength(0);
    await api('delete', `voices/${created.voiceId}`).expect(200);
    expect(vendor.voices.size).toBe(0);
  });

  it('still knows a voice after the restart', async () => {
    const { voiceId } = await register('voice-kept');
    await restartEmpty();

    const read = await api('get', `voices/${voiceId}`).expect(200);
    expect(read.body).toEqual({ voiceId, status: 'ready' });
    expect(vendor.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /v1/voices',
    ]);
    // Now it is on record again: the vendor is not asked a second time.
    await api('get', `voices/${voiceId}`).expect(200);
    expect(vendor.calls).toHaveLength(1);
    await api('delete', `voices/${voiceId}`).expect(200);
  });

  it('reads a story in a voice it had lost track of', async () => {
    const { voiceId } = await register('voice-reader');
    await restartEmpty();

    const created = await api('post', 'story-jobs')
      .send({
        familyId: 'family-kim',
        storyId: 'lionmouse',
        idempotencyKey: 'job-after-restart',
        sentences: [
          '사자가 낮잠을 자고 있었어요.',
          '누가 내 낮잠을 깨웠느냐!',
        ].map((text, index) => ({
          sentenceId: `s${index + 1}`,
          text,
          voiceId,
        })),
      })
      .expect(200);
    let body = created.body as JobBody;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (!body.sentences.some((s) => s.status === 'pending')) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
      body = (await api('get', `story-jobs/${body.jobId}`).expect(200))
        .body as JobBody;
    }
    expect(body.status).toBe('completed');
    expect(vendor.of('GET', '/v1/voices')).toHaveLength(1);
    expect(
      vendor.of('POST', '/v1/text-to-speech/').map((call) => call.path),
    ).toEqual(
      Array.from(
        { length: 2 },
        () => `/v1/text-to-speech/${vendorIdOf(voiceId)}`,
      ),
    );
    await api('delete', `voices/${voiceId}`).expect(200);
  });

  it('deletes at the vendor a voice it had lost track of', async () => {
    const { voiceId } = await register('voice-removed');
    const vendorId = vendorIdOf(voiceId);
    await restartEmpty();

    const removed = await api('delete', `voices/${voiceId}`).expect(200);
    expect(removed.body).toEqual({ voiceId, status: 'deleted' });
    expect(vendor.of('DELETE', '/v1/voices/').map((call) => call.path)).toEqual(
      [`/v1/voices/${vendorId}`],
    );
    expect(vendor.voices.has(vendorId!)).toBe(false);
    expect((await api('get', `voices/${voiceId}`).expect(200)).body).toEqual({
      voiceId,
      status: 'deleted',
    });
  });

  it('does not answer "not found" for a deletion while the vendor cannot be asked', async () => {
    const { voiceId } = await register('voice-unasked');
    const vendorId = vendorIdOf(voiceId)!;
    await restartEmpty();

    vendor.listFailures.push({ status: 500, vendorCode: 'internal_error' });
    const refused = await api('delete', `voices/${voiceId}`).expect(503);
    expect(refused.body).toMatchObject({ code: 'VOICE_LOOKUP_FAILED' });
    expect(JSON.stringify(refused.body)).not.toContain('vendor text');
    expect(vendor.voices.has(vendorId)).toBe(true);

    vendor.listFailures.push({ status: 429, vendorCode: 'too_many_requests' });
    const unread = await api('get', `voices/${voiceId}`).expect(503);
    expect(unread.body).toMatchObject({ code: 'VOICE_LOOKUP_FAILED' });

    await api('delete', `voices/${voiceId}`).expect(200);
    expect(vendor.voices.has(vendorId)).toBe(false);
  });

  it('answers "not found" only when the vendor has no such voice either', async () => {
    const unknown = `v_${'0'.repeat(32)}`;
    const read = await api('get', `voices/${unknown}`).expect(404);
    expect(read.body).toMatchObject({ code: 'VOICE_NOT_FOUND' });
    await api('delete', `voices/${unknown}`).expect(404);
    expect(vendor.of('GET', '/v1/voices')).toHaveLength(2);
    expect(vendor.of('DELETE', '/v1/voices/')).toHaveLength(0);
  });

  it('gives a repeated registration the voice it already made', async () => {
    const first = await register('voice-dad');
    const made = vendor.voices.size;
    await restartEmpty();

    const again = await register('voice-dad');
    expect(again).toEqual({ voiceId: first.voiceId, status: 'ready' });
    expect(vendor.of('POST', '/v1/voices/add')).toHaveLength(0);
    expect(vendor.voices.size).toBe(made);
    await api('delete', `voices/${first.voiceId}`).expect(200);
  });

  it('cancels a registration it had lost track of by deleting its voice', async () => {
    const { voiceId } = await register('voice-aunt');
    const vendorId = vendorIdOf(voiceId)!;
    await restartEmpty();

    await api('delete', 'voice-registrations/voice-aunt')
      .send({ familyId: 'family-kim' })
      .expect(200);
    expect(vendor.voices.has(vendorId)).toBe(false);
    // The key stays cancelled: a late registration makes no voice.
    await api('post', 'voices').send(registration('voice-aunt')).expect(409);
    expect(vendor.of('POST', '/v1/voices/add')).toHaveLength(0);
  });

  it('left no voice behind at the vendor in any of the above', () => {
    expect(vendor.names.size).toBe(7);
    expect(vendor.voices.size).toBe(0);
  });
});
