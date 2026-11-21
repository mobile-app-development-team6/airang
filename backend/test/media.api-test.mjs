import { beforeEach, afterEach, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { readdir, stat, mkdir, rename, rmdir } from 'node:fs/promises';
import request from 'supertest';
import sharp from 'sharp';
import { createApiContext } from './support/api-context.mjs';
import { MediaStorage } from '../dist/media/media.storage.js';
function wav(seconds = 60) {
  const buffer = Buffer.alloc(44 + 32000 * seconds);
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
  buffer.writeUInt32LE(32000 * seconds, 40);
  return buffer;
}
describe('private media upload, sanitization and deletion', () => {
  let ctx, owner, member, outsider, family, png, key;
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const upload = (
    buffer,
    mime,
    purpose = 'image',
    idempotencyKey = randomUUID(),
    user = owner,
  ) =>
    auth('post', `/families/${family.id}/media`, user)
      .field('purpose', purpose)
      .field('idempotencyKey', idempotencyKey)
      .attach('file', buffer, {
        filename: '../../private-original.png',
        contentType: mime,
      });
  const download = (id, user = owner) =>
    auth('get', `/media/${id}/content`, user)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
  beforeEach(async () => {
    key = randomUUID();
    ctx = await createApiContext('media');
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    outsider = await ctx.user('outsider');
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const invite = (
      await auth('post', `/families/${family.id}/invites`)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await auth('post', '/invites/accept', member)
      .send({ token: invite.token })
      .expect(200);
    png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#8957e5' },
    })
      .withMetadata({ exif: { IFD0: { Artist: 'PRIVATE TEST METADATA' } } })
      .png()
      .toBuffer();
  });
  afterEach(async () => {
    await ctx?.close();
  });
  it('stores one sanitized image, strips metadata and exposes no storage paths', async () => {
    const image = (await upload(png, 'image/png', 'image', key).expect(201)).body;
    const repeated = (await upload(png, 'image/png', 'image', key).expect(201))
      .body;
    expect(repeated.id).toBe(image.id);
    expect(image.contentType).toBe('image/webp');
    expect(JSON.stringify(image)).not.toMatch(/storage|hash|private-original/);
    const response = await download(image.id).expect(200);
    expect(response.headers['cache-control']).toBe('private, no-cache');
    expect(response.headers.etag).toBe(`"${image.id}"`);
    expect(response.headers['content-type']).toMatch(/image\/webp/);
    expect(response.headers['content-disposition']).toBe('inline');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    // A reader whose copy is current is told so: nothing is read from storage or sent.
    const storage = ctx.app.get(MediaStorage);
    const read = storage.read.bind(storage);
    let reads = 0;
    storage.read = (key) => {
      reads++;
      return read(key);
    };
    for (const held of [response.headers.etag, `W/${response.headers.etag}`, `"x", ${response.headers.etag}`]) {
      const current = await auth('get', `/media/${image.id}/content`)
        .set('If-None-Match', held)
        .expect(304);
      expect(current.text).toBe('');
      expect(current.headers.etag).toBe(response.headers.etag);
      expect(current.headers['cache-control']).toBe('private, no-cache');
    }
    expect(reads).toBe(0);
    await download(image.id).set('If-None-Match', '"another"').expect(200);
    expect(reads).toBe(1);
    storage.read = read;
    // Holding a copy does not answer for someone who may not read the file.
    await auth('get', `/media/${image.id}/content`, outsider)
      .set('If-None-Match', response.headers.etag)
      .expect(404);
    const metadata = await sharp(response.body).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.exif).toBeUndefined();
    expect(response.body.includes(Buffer.from('PRIVATE TEST METADATA'))).toBe(
      false,
    );
    expect(await readdir(ctx.mediaRoot)).toHaveLength(1);
    const changed = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    await upload(changed, 'image/png', 'image', key).expect(409);
  });
  it('requires membership and uploader/owner deletion rights', async () => {
    const image = (await upload(png, 'image/png').expect(201)).body;
    await auth('get', `/media/${image.id}`, outsider).expect(404);
    await download(image.id, outsider).expect(404);
    await auth('get', `/media/${image.id}`, member).expect(200);
    await auth('delete', `/media/${image.id}`, member).expect(403);
    await request(ctx.http)
      .get(`/api/v1/media/${image.id}/content`)
      .expect(401);
    await upload(png, 'image/png', 'image', randomUUID(), outsider).expect(404);
  });
  it('rejects disguised image/WAV inputs and oversized multipart uploads', async () => {
    await upload(
      Buffer.from('<svg><script>bad</script></svg>'),
      'image/svg+xml',
    ).expect(400);
    await upload(png, 'image/jpeg').expect(400);
    await upload(Buffer.from('not wav'), 'audio/wav', 'voice').expect(400);
    await upload(Buffer.alloc(12 * 1024 * 1024 + 1), 'image/png').expect(413);
  });
  it('validates PCM WAV bytes and protects raw enrollment samples from other members', async () => {
    expect((await upload(wav(1), 'audio/wav', 'voice').expect(400)).body.code).toBe('SAMPLE_TOO_SHORT');
    const recording = (await upload(wav(1), 'audio/wav', 'recording').expect(201)).body;
    await auth('delete', `/media/${recording.id}`).expect(204);
    const sample = wav();
    const voice = (await upload(sample, 'audio/wav', 'voice').expect(201)).body;
    expect(voice.contentType).toBe('audio/wav');
    await download(voice.id, member).expect(404);
    const response = await download(voice.id).expect(200);
    expect(response.body).toEqual(sample);
    expect(response.headers['content-type']).toMatch(/audio\/wav/);
    // The raw enrollment sample is never left in a client cache.
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers.etag).toBeUndefined();
    await download(voice.id).set('If-None-Match', `"${voice.id}"`).expect(200);
  });
  it('deletes physical media before reporting success and prevents resurrection', async () => {
    const image = (await upload(png, 'image/png', 'image', key).expect(201)).body;
    const [row] = await ctx.source.query(
      'SELECT storage_key FROM media WHERE id=$1',
      [image.id],
    );
    expect((await stat(`${ctx.mediaRoot}/${row.storage_key}`)).isFile()).toBe(
      true,
    );
    await auth('delete', `/media/${image.id}`).expect(204);
    await auth('delete', `/media/${image.id}`).expect(204);
    await download(image.id).expect(404);
    expect(
      (
        await ctx.source.query('SELECT state FROM media WHERE id=$1', [
          image.id,
        ])
      )[0].state,
    ).toBe('deleted');
    expect(await readdir(ctx.mediaRoot)).toHaveLength(0);
    await upload(png, 'image/png', 'image', key).expect(409);
  });
  it('persists deletion failure, hides the file and completes a later retry', async () => {
    const voice = (await upload(wav(), 'audio/wav', 'voice').expect(201)).body;
    const [row] = await ctx.source.query(
      'SELECT storage_key FROM media WHERE id=$1',
      [voice.id],
    );
    const file = `${ctx.mediaRoot}/${row.storage_key}`;
    const backup = file + '.backup';
    await rename(file, backup);
    await mkdir(file);
    const failed = await auth('delete', `/media/${voice.id}`).expect(503);
    expect(failed.body.code).toBe('MEDIA_UNAVAILABLE');
    expect(
      (
        await ctx.source.query('SELECT state FROM media WHERE id=$1', [
          voice.id,
        ])
      )[0].state,
    ).toBe('deleting');
    await download(voice.id).expect(404);
    await rmdir(file);
    await rename(backup, file);
    await auth('delete', `/media/${voice.id}`).expect(204);
    expect(
      (
        await ctx.source.query('SELECT state FROM media WHERE id=$1', [
          voice.id,
        ])
      )[0].state,
    ).toBe('deleted');
    expect(await readdir(ctx.mediaRoot)).toEqual([]);
  });
  it('keeps the production upload limit at ten requests per minute, including retries', async () => {
    for (let n = 0; n < 10; n++)
      await upload(png, 'image/png', 'image', key).expect(201);
    await upload(png, 'image/png', 'image', key).expect(429);
    expect(await readdir(ctx.mediaRoot)).toHaveLength(1);
  });
});
