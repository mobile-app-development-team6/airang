import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { toneWav } from '../src/audio/wav.js';

/**
 * Calls this service with the backend's own adapter, over a real socket.
 * The adapter validates every response, so a contract mismatch fails here
 * before it fails in the backend. Skipped when the backend is not checked out.
 */
const ADAPTER_PATH = fileURLToPath(
  new URL('../../backend/src/ai/http-ai.adapter.ts', import.meta.url),
);
const KEY = 'e2e-only-service-key-0001';

interface VoiceResult {
  voiceId: string;
  status: string;
}
interface VoiceRequest {
  familyId: string;
  sampleMediaId: string;
  idempotencyKey: string;
  sampleBase64?: string;
  sampleContentType?: 'audio/wav';
}
interface JobResult {
  jobId: string;
  status: string;
  sentences: Array<{
    sentenceId: string;
    status: string;
    audioUrl?: string;
    expiresAt?: string;
    errorCode?: string;
  }>;
}
interface SynthesisRequest {
  familyId: string;
  storyId: string;
  idempotencyKey: string;
  sentences: Array<{ sentenceId: string; text: string; voiceId: string }>;
}
interface BackendAdapter {
  synthesize(input: SynthesisRequest): Promise<JobResult>;
  getJob(jobId: string): Promise<JobResult>;
  registerVoice(input: VoiceRequest): Promise<VoiceResult>;
  getVoice(voiceId: string): Promise<VoiceResult>;
  deleteVoice(voiceId: string): Promise<VoiceResult>;
  cancelVoiceRegistration(input: VoiceRequest): Promise<void>;
}
type AdapterClass = new (options: {
  baseUrl: string;
  apiKey: string;
  audioHosts: string[];
  allowLocalHttp: boolean;
}) => BackendAdapter;

describe.skipIf(!existsSync(ADAPTER_PATH))(
  'backend HttpAiAdapter against this service (e2e)',
  () => {
    let app: NestExpressApplication;
    let Adapter: AdapterClass;
    let baseUrl: string;
    let adapter: BackendAdapter;

    const voice = (key: string, pitch = 200, ms = 1500): VoiceRequest => ({
      familyId: 'family-1',
      sampleMediaId: 'media-1',
      idempotencyKey: key,
      sampleBase64: toneWav(ms, pitch).toString('base64'),
      sampleContentType: 'audio/wav',
    });

    const codeOf = async (run: () => Promise<unknown>) => {
      const error = (await run().then(
        () => null,
        (caught: unknown) => caught,
      )) as { name?: string; code?: string } | null;
      expect(error?.name).toBe('AiError');
      return error?.code;
    };

    beforeAll(async () => {
      process.env.NODE_ENV = 'test';
      process.env.AI_SERVICE_KEY = KEY;
      process.env.VOICE_PROVIDER = 'mock';
      process.env.AI_DATABASE_PATH = ':memory:';
      process.env.AI_AUDIO_DIR = join(tmpdir(), `airang-ai-e2e-${process.pid}`);
      process.env.VOICE_SAMPLE_MIN_SECONDS = '1';
      process.env.TTS_RETRY_BASE_MS = '0';
      // The adapter only accepts https links on a host it was told to trust.
      process.env.AUDIO_PUBLIC_BASE_URL = 'https://audio.example.invalid/v1';
      const { AppModule } = await import('../src/app.module.js');
      const { configureApp } = await import('../src/configure-app.js');

      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication<NestExpressApplication>();
      configureApp(app);
      await app.listen(0, '127.0.0.1');
      const { port } = app.getHttpServer().address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}/v1/`;

      const adapterUrl = pathToFileURL(ADAPTER_PATH).href;
      ({ HttpAiAdapter: Adapter } = (await import(
        /* @vite-ignore */ adapterUrl
      )) as { HttpAiAdapter: AdapterClass });
      adapter = new Adapter({
        baseUrl,
        apiKey: KEY,
        audioHosts: ['audio.example.invalid'],
        allowLocalHttp: true,
      });
    });

    afterAll(async () => {
      await app?.close();
      rmSync(process.env.AI_AUDIO_DIR as string, {
        recursive: true,
        force: true,
      });
    });

    it('registers a voice and repeats the same answer for the same key', async () => {
      const first = await adapter.registerVoice(voice('adapter-1'));
      expect(first.status).toBe('ready');
      expect(await adapter.registerVoice(voice('adapter-1'))).toEqual(first);
      expect(await adapter.getVoice(first.voiceId)).toEqual(first);
    });

    it('maps a reused key with another sample to CONFLICT', async () => {
      await adapter.registerVoice(voice('adapter-2'));
      expect(
        await codeOf(() => adapter.registerVoice(voice('adapter-2', 300))),
      ).toBe('CONFLICT');
    });

    it('passes a too short sample on as SAMPLE_TOO_SHORT', async () => {
      expect(
        await codeOf(() => adapter.registerVoice(voice('adapter-3', 200, 400))),
      ).toBe('SAMPLE_TOO_SHORT');
    });

    it('maps a sample that is not a WAV file to INVALID_REQUEST', async () => {
      expect(
        await codeOf(() =>
          adapter.registerVoice({
            ...voice('adapter-3b'),
            sampleBase64: Buffer.from('not a wav file').toString('base64'),
          }),
        ),
      ).toBe('INVALID_REQUEST');
    });

    it('deletes a voice and still answers for it afterwards', async () => {
      const { voiceId } = await adapter.registerVoice(voice('adapter-4'));
      expect(await adapter.deleteVoice(voiceId)).toEqual({
        voiceId,
        status: 'deleted',
      });
      expect(await adapter.getVoice(voiceId)).toEqual({
        voiceId,
        status: 'deleted',
      });
      // The backend treats a second delete as done.
      expect((await adapter.deleteVoice(voiceId)).status).toBe('deleted');
    });

    it('maps an unknown voice to NOT_FOUND', async () => {
      expect(await codeOf(() => adapter.getVoice('v_missing'))).toBe(
        'NOT_FOUND',
      );
      expect(await codeOf(() => adapter.deleteVoice('v_missing'))).toBe(
        'NOT_FOUND',
      );
    });

    it('cancels a registration by key and blocks its late arrival', async () => {
      const {
        sampleBase64: _sample,
        sampleContentType: _type,
        ...lost
      } = voice('adapter-5');
      await expect(
        adapter.cancelVoiceRegistration(lost),
      ).resolves.toBeUndefined();
      expect(
        await codeOf(() => adapter.registerVoice(voice('adapter-5'))),
      ).toBe('CONFLICT');
    });

    it('cancels a registration whose answer was lost', async () => {
      const { voiceId } = await adapter.registerVoice(voice('adapter-6'));
      await adapter.cancelVoiceRegistration(voice('adapter-6'));
      expect((await adapter.getVoice(voiceId)).status).toBe('deleted');
    });

    const synthesis = (
      key: string,
      voiceIds: string[],
      texts = [
        '호랑이가 나타났어요.',
        '떡 하나 주면 안 잡아먹지!',
        '어머니는 떡을 주었어요.',
      ],
    ): SynthesisRequest => ({
      familyId: 'family-1',
      storyId: 'haedal',
      idempotencyKey: key,
      sentences: texts.map((text, index) => ({
        sentenceId: `s${index + 1}`,
        text,
        voiceId: voiceIds[index % voiceIds.length],
      })),
    });

    it('generates a story and returns links the backend accepts', async () => {
      const { voiceId } = await adapter.registerVoice(
        voice('adapter-job-voice'),
      );
      const job = await adapter.synthesize(
        synthesis('adapter-job-1', [voiceId]),
      );

      expect(job.status).toBe('completed');
      expect(job.sentences.map((s) => s.sentenceId)).toEqual([
        's1',
        's2',
        's3',
      ]);
      for (const sentence of job.sentences) {
        const url = new URL(sentence.audioUrl ?? '');
        expect(url.protocol).toBe('https:');
        expect(url.hostname).toBe('audio.example.invalid');
        // BE-17 rejects a completed sentence without a future expiry.
        expect(Date.parse(sentence.expiresAt ?? '')).toBeGreaterThan(
          Date.now(),
        );
      }
      const polled = await adapter.getJob(job.jobId);
      expect(polled.jobId).toBe(job.jobId);
      expect(polled.status).toBe('completed');
    });

    it('repeats the same job for a resent attempt and maps a changed one to CONFLICT', async () => {
      const { voiceId } = await adapter.registerVoice(
        voice('adapter-job-voice'),
      );
      const first = await adapter.synthesize(
        synthesis('adapter-job-2', [voiceId]),
      );
      const resent = await adapter.synthesize(
        synthesis('adapter-job-2', [voiceId]),
      );
      expect(resent.jobId).toBe(first.jobId);
      expect(
        await codeOf(() =>
          adapter.synthesize(
            synthesis('adapter-job-2', [voiceId], ['다른 문장이에요.']),
          ),
        ),
      ).toBe('CONFLICT');
    });

    it('returns a failed job in a shape the adapter accepts', async () => {
      const job = await adapter.synthesize(
        synthesis('adapter-job-3', ['v_nobody']),
      );
      expect(job.status).toBe('failed');
      expect(job.sentences.every((s) => s.status === 'failed')).toBe(true);
      expect(job.sentences[0].errorCode).toBe('VOICE_NOT_READY');
      expect(job.sentences.some((s) => s.audioUrl !== undefined)).toBe(false);
    });

    it('returns a partial job when only some voices are usable', async () => {
      const { voiceId } = await adapter.registerVoice(
        voice('adapter-job-voice'),
      );
      const job = await adapter.synthesize(
        synthesis('adapter-job-4', [voiceId, 'v_nobody']),
      );
      expect(job.status).toBe('partial');
      expect(job.sentences.map((s) => s.status)).toEqual([
        'completed',
        'failed',
        'completed',
      ]);
    });

    it('maps an unknown job to NOT_FOUND', async () => {
      expect(await codeOf(() => adapter.getJob('j_missing'))).toBe('NOT_FOUND');
    });

    it('is refused by a backend that does not list the audio host', async () => {
      const strict = new Adapter({
        baseUrl,
        apiKey: KEY,
        audioHosts: ['cdn.example.invalid'],
        allowLocalHttp: true,
      });
      const { voiceId } = await adapter.registerVoice(
        voice('adapter-job-voice'),
      );
      expect(
        await codeOf(() =>
          strict.synthesize(synthesis('adapter-job-5', [voiceId])),
        ),
      ).toBe('INVALID_RESPONSE');
    });

    it('maps a wrong service key to AUTH_FAILED', async () => {
      const stranger = new Adapter({
        baseUrl,
        apiKey: 'e2e-only-service-key-9999',
        audioHosts: ['audio.example.invalid'],
        allowLocalHttp: true,
      });
      expect(await codeOf(() => stranger.getVoice('v_any'))).toBe(
        'AUTH_FAILED',
      );
    });
  },
);
