import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { AudioUrlSigner } from '../src/audio/audio-url.js';
import type { SentenceAudioService } from '../src/audio/sentence-audio.service.js';
import { readWavInfo, toneWav } from '../src/audio/wav.js';

const KEY = 'e2e-only-service-key-0001';
const TEXT = '옛날 옛날에 곰이 살았어요.';

describe('Audio links (e2e)', () => {
  let app: NestExpressApplication;
  let sentences: SentenceAudioService;
  let signer: AudioUrlSigner;
  let directory: string;

  /** Path and query of a signed link, as the player would request it. */
  const pathOf = (audioUrl: string) => {
    const url = new URL(audioUrl);
    return url.pathname + url.search;
  };

  const registerVoice = async (key: string) => {
    const response = await request(app.getHttpServer())
      .post('/v1/voices')
      .set('Authorization', `Bearer ${KEY}`)
      .send({
        familyId: 'family-1',
        sampleMediaId: 'media-1',
        idempotencyKey: key,
        sampleBase64: toneWav(1500, 200).toString('base64'),
        sampleContentType: 'audio/wav',
      })
      .expect(200);
    return (response.body as { voiceId: string }).voiceId;
  };

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-e2e-audio-'));
    process.env.NODE_ENV = 'test';
    process.env.AI_SERVICE_KEY = KEY;
    process.env.VOICE_PROVIDER = 'mock';
    process.env.AI_DATABASE_PATH = ':memory:';
    process.env.AI_AUDIO_DIR = join(directory, '.data', 'audio');
    process.env.AUDIO_PUBLIC_BASE_URL = 'https://ai.example.test/v1';
    process.env.VOICE_SAMPLE_MIN_SECONDS = '1';
    process.env.TTS_RETRY_BASE_MS = '0';
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/configure-app.js');
    const { SentenceAudioService: SentenceAudio } =
      await import('../src/audio/sentence-audio.service.js');
    const { AudioUrlSigner: Signer } =
      await import('../src/audio/audio-url.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    sentences = app.get(SentenceAudio);
    signer = app.get(Signer);
  });

  afterAll(async () => {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('serves a generated clip to a player that has only the link', async () => {
    const voiceId = await registerVoice('audio-1');
    const audio = await sentences.synthesize({ voiceId, text: TEXT });
    const signed = signer.sign(audio.fileName);
    expect(signed.audioUrl).toMatch(
      /^https:\/\/ai\.example\.test\/v1\/audio\/[0-9a-f]{64}\.wav\?expires=\d+&signature=[\w-]+$/,
    );
    expect(Date.parse(signed.expiresAt)).toBeGreaterThan(Date.now());

    // No Authorization header: the link itself is the permission.
    const response = await request(app.getHttpServer())
      .get(pathOf(signed.audioUrl))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(response.headers['content-type']).toBe('audio/wav');
    expect(response.headers['cache-control']).toMatch(/^private, max-age=\d+$/);
    expect(readWavInfo(response.body as Buffer).durationMs).toBe(
      audio.durationMs,
    );
  });

  it('answers a range request, as media players send', async () => {
    const voiceId = await registerVoice('audio-2');
    const audio = await sentences.synthesize({ voiceId, text: TEXT });
    const response = await request(app.getHttpServer())
      .get(pathOf(signer.sign(audio.fileName).audioUrl))
      .set('Range', 'bytes=0-43')
      .expect(206);
    expect(response.headers['content-range']).toMatch(/^bytes 0-43\/\d+$/);
  });

  it('refuses a link that was changed, has expired, or carries no signature', async () => {
    const voiceId = await registerVoice('audio-3');
    const audio = await sentences.synthesize({ voiceId, text: TEXT });
    const good = new URL(signer.sign(audio.fileName).audioUrl);
    const server = request(app.getHttpServer());
    const invalid = { statusCode: 403, code: 'AUDIO_URL_INVALID' };

    const later = new URL(good);
    later.searchParams.set(
      'expires',
      String(Number(good.searchParams.get('expires')) + 3600),
    );
    expect(
      (await server.get(later.pathname + later.search).expect(403)).body,
    ).toMatchObject(invalid);

    const expired = signer.sign(audio.fileName, Date.now() - 3_600_000);
    expect(
      (await server.get(pathOf(expired.audioUrl)).expect(403)).body,
    ).toMatchObject(invalid);

    await server.get(good.pathname).expect(403);
    await server
      .get(good.pathname)
      .set('Authorization', `Bearer ${KEY}`)
      .expect(403);
  });

  it('refuses names outside the audio folder', async () => {
    const server = request(app.getHttpServer());
    await server
      .get('/v1/audio/..%2F..%2Fpackage.json?expires=9999999999&signature=x')
      .expect(403);
    await server
      .get('/v1/audio/ai.sqlite?expires=9999999999&signature=x')
      .expect(403);
  });

  it('answers 404 for a validly signed link to a clip that does not exist', async () => {
    const missing = signer.sign(`${'0'.repeat(64)}.wav`);
    const response = await request(app.getHttpServer())
      .get(pathOf(missing.audioUrl))
      .expect(404);
    expect(response.body).toMatchObject({ code: 'AUDIO_NOT_FOUND' });
  });

  it('stops serving a clip the moment its voice is deleted', async () => {
    const voiceId = await registerVoice('audio-4');
    const audio = await sentences.synthesize({ voiceId, text: TEXT });
    const path = pathOf(signer.sign(audio.fileName).audioUrl);
    await request(app.getHttpServer()).get(path).expect(200);

    await request(app.getHttpServer())
      .delete(`/v1/voices/${voiceId}`)
      .set('Authorization', `Bearer ${KEY}`)
      .expect(200);

    await request(app.getHttpServer()).get(path).expect(404);
    await expect(
      sentences.synthesize({ voiceId, text: TEXT }),
    ).rejects.toMatchObject({ code: 'VOICE_NOT_READY' });
  });
});
