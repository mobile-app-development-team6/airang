import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { AiError } from '../dist/ai/ai.contract.js';
import { MediaService } from '../dist/media/media.service.js';
import { MediaStorage } from '../dist/media/media.storage.js';

function wav() {
  const buffer = Buffer.alloc(44 + 32000 * 60);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24);
  buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(32000 * 60, 40);
  return buffer;
}
class RejectingAi extends MockAiAdapter {
  /** @type {string|null} */
  registrationError = null;
  async registerVoice(input) {
    if (this.registrationError) throw new AiError(this.registrationError);
    return super.registerVoice(input);
  }
}

describe('voice recordings and registrations that were left behind', () => {
  const adapter = new RejectingAi();
  let ctx, owner, family;
  const auth = (method, path) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const upload = async () =>
    (
      await auth('post', `/families/${family.id}/media`)
        .field('purpose', 'voice')
        .field('idempotencyKey', randomUUID())
        .attach('file', wav(), {
          filename: 'sample.wav',
          contentType: 'audio/wav',
        })
        .expect(201)
    ).body;
  const register = (sample) =>
    auth('post', `/families/${family.id}/voices`).send({
      sampleMediaId: sample.id,
      consent: true,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    });
  const stored = async (id) =>
    (
      await ctx.source.query(
        'SELECT state,storage_key FROM media WHERE id=$1',
        [id],
      )
    )[0];
  beforeAll(async () => {
    ctx = await createApiContext('voicerecovery', {
      aiMode: 'mock',
      aiAdapter: adapter,
    });
    owner = await ctx.user('owner');
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('removes the enrollment recording together with the voice', async () => {
    const sample = await upload();
    const voice = (await register(sample).expect(202)).body;
    expect(voice.state).toBe('ready');
    // Readable until the voice goes. (Only the metadata is fetched: the file is 1.9 MB.)
    await auth('get', `/media/${sample.id}`).expect(200);
    expect(
      (await auth('delete', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('deleted');
    await auth('get', `/media/${sample.id}`).expect(404);
    await auth('get', `/media/${sample.id}/content`).expect(404);
    const media = await stored(sample.id);
    expect(media.state).toBe('deleted');
    expect(existsSync(join(ctx.mediaRoot, media.storage_key))).toBe(false);
    // The recording cannot be used for another voice afterwards.
    expect((await register(sample).expect(403)).body.code).toBe(
      'OWN_VOICE_SAMPLE_REQUIRED',
    );
  });

  it('keeps the recording hidden when its file cannot be removed and finishes on the next sweep', async () => {
    const sample = await upload();
    const voice = (await register(sample).expect(202)).body;
    const storage = ctx.app.get(MediaStorage);
    const remove = storage.remove.bind(storage);
    storage.remove = async () => {
      throw new Error('storage unavailable');
    };
    try {
      expect(
        (await auth('delete', `/voices/${voice.id}`).expect(200)).body.state,
      ).toBe('deleted');
      await auth('get', `/media/${sample.id}/content`).expect(404);
      expect(await ctx.app.get(MediaService).processPendingDeletions()).toEqual(
        { attempted: 1, remaining: 1 },
      );
    } finally {
      storage.remove = remove;
    }
    const media = await stored(sample.id);
    expect(media.state).toBe('deleting');
    expect(existsSync(join(ctx.mediaRoot, media.storage_key))).toBe(true);
    expect(await ctx.app.get(MediaService).processPendingDeletions()).toEqual({
      attempted: 1,
      remaining: 0,
    });
    expect((await stored(sample.id)).state).toBe('deleted');
    expect(existsSync(join(ctx.mediaRoot, media.storage_key))).toBe(false);
    expect(
      (
        await ctx.source.query('SELECT state FROM voice_profiles WHERE id=$1', [
          voice.id,
        ])
      )[0].state,
    ).toBe('deleted');
  });

  it('fails a registration that was abandoned mid-request so it can be retried', async () => {
    const sample = await upload();
    const voice = (await register(sample).expect(202)).body;
    await ctx.source.query(
      "UPDATE voice_profiles SET state='registering',updated_at=now()-interval '30 seconds' WHERE id=$1",
      [voice.id],
    );
    // A registration that may still be running is left alone.
    expect(
      (await auth('get', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('registering');
    await ctx.source.query(
      "UPDATE voice_profiles SET updated_at=now()-interval '3 minutes' WHERE id=$1",
      [voice.id],
    );
    expect(
      (await auth('get', `/voices/${voice.id}`).expect(200)).body,
    ).toMatchObject({ state: 'failed', errorCode: 'TIMEOUT' });
    expect(
      (await auth('post', `/voices/${voice.id}/retry`).expect(202)).body.state,
    ).toBe('ready');
    await auth('delete', `/voices/${voice.id}`).expect(200);
  });

  it('reports a recording without speech and refuses to retry it with the same sample', async () => {
    const sample = await upload();
    adapter.registrationError = 'SAMPLE_NOT_SPEECH';
    const voice = (await register(sample).expect(202)).body;
    adapter.registrationError = null;
    expect(voice).toMatchObject({
      state: 'failed',
      errorCode: 'SAMPLE_NOT_SPEECH',
    });
    expect(
      (await auth('post', `/voices/${voice.id}/retry`).expect(409)).body.code,
    ).toBe('VOICE_RETRY_NOT_ALLOWED');
    expect(
      (await auth('delete', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('deleted');
    await auth('get', `/media/${sample.id}`).expect(404);
  });
});
