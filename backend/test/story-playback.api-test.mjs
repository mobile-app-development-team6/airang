import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { seedCatalog } from '../dist/content/catalog-seed.js';
function wav(seconds = 1) {
  const b = Buffer.alloc(44 + 32000 * seconds);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(32000 * seconds, 40);
  return b;
}
describe('reading progress, private recordings and atomic completion', () => {
  let ctx, owner, member, outsider, family, child, session, recording;
  const story = '20000000-0000-4000-8000-000000000001';
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const base = () => `/families/${family.id}/stories/${story}`;
  const start = (extra = {}) =>
    auth('post', `${base()}/reading-sessions`).send({
      childId: child.id,
      idempotencyKey: randomUUID(),
      ...extra,
    });
  beforeAll(async () => {
    ctx = await createApiContext('playback');
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    outsider = await ctx.user('outsider');
    await seedCatalog(ctx.source);
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    child = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Private child',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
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
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('persists one session per request and isolates personal resume positions', async () => {
    const key = randomUUID();
    const results = await Promise.all([
      start({ idempotencyKey: key }),
      start({ idempotencyKey: key }),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    session = results[0].body;
    expect(results[1].body.id).toBe(session.id);
    expect(session.progressSource).toBe('client-reported');
    await auth('get', `/reading-sessions/${session.id}`, member).expect(404);
    await auth('get', `/reading-sessions/${session.id}`, outsider).expect(404);
    await start({ childId: randomUUID() }).expect(404);
  });
  it('validates sentence bounds, cumulative seconds, versions and progress retry keys', async () => {
    const path = `/reading-sessions/${session.id}/progress`;
    const input = {
      version: 1,
      position: 2,
      elapsedSeconds: 62,
      idempotencyKey: randomUUID(),
    };
    await auth('put', path)
      .send({ ...input, position: 4 })
      .expect(400);
    await auth('put', path)
      .send({ ...input, elapsedSeconds: -1 })
      .expect(400);
    await auth('put', path)
      .send({ ...input, voiceId: 'spoof' })
      .expect(400);
    session = (await auth('put', path).send(input).expect(200)).body;
    expect(session.elapsedSeconds).toBe(62);
    expect(session.version).toBe(2);
    expect((await auth('put', path).send(input).expect(200)).body.version).toBe(
      2,
    );
    await auth('put', path)
      .send({ ...input, position: 3 })
      .expect(409);
    await auth('put', path)
      .send({ ...input, idempotencyKey: randomUUID() })
      .expect(409);
    await auth('put', path)
      .send({
        ...input,
        version: 2,
        elapsedSeconds: 61,
        idempotencyKey: randomUUID(),
      })
      .expect(400);
    const concurrent = await Promise.all([
      auth('put', path).send({
        ...input,
        version: 2,
        position: 3,
        idempotencyKey: randomUUID(),
      }),
      auth('put', path).send({
        ...input,
        version: 2,
        position: 3,
        idempotencyKey: randomUUID(),
      }),
    ]);
    expect(concurrent.map((r) => r.status).sort()).toEqual([200, 409]);
  });
  it('atomically creates a single activity on concurrent completion and prevents resurrection after deletion', async () => {
    const incomplete = (await start().expect(201)).body;
    await auth('post', `/reading-sessions/${incomplete.id}/completions`)
      .send({ reaction: '즐거워요' })
      .expect(409);
    const path = `/reading-sessions/${session.id}/completions`;
    const input = { reaction: '즐거워요', memo: '함께 읽었어요' };
    const results = await Promise.all([
      auth('post', path).send(input),
      auth('post', path).send(input),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results[0].body.activityId).toBe(results[1].body.activityId);
    const id = results[0].body.activityId;
    const activity = (
      await auth('get', `/families/${family.id}/activities/${id}`).expect(200)
    ).body;
    expect(activity.durationSeconds).toBe(62);
    expect(activity.kind).toBe('story');
    expect(
      await ctx.source.query(
        'SELECT id FROM activities WHERE creation_key=$1',
        [session.id],
      ),
    ).toHaveLength(1);
    await auth('post', path)
      .send({ ...input, reaction: '아쉬워요' })
      .expect(409);
    await auth(
      'delete',
      `/families/${family.id}/activities/${id}?version=1`,
    ).expect(204);
    await auth('post', path).send(input).expect(200);
    expect(
      await ctx.source.query(
        'SELECT id FROM activities WHERE creation_key=$1',
        [session.id],
      ),
    ).toHaveLength(1);
  });
  it('requires owned recording media and explicit family sharing, preserving private playback access', async () => {
    const upload = (purpose, user = owner) =>
      auth('post', `/families/${family.id}/media`, user)
        .field('purpose', purpose)
        .field('idempotencyKey', randomUUID())
        .attach('file', wav(purpose === 'voice' ? 60 : 1), {
          filename: 'recording.wav',
          contentType: 'audio/wav',
        });
    const media = (await upload('recording').expect(201)).body;
    const other = (await upload('recording', member).expect(201)).body;
    const sample = (await upload('voice').expect(201)).body;
    const input = {
      sentenceId: 's1',
      mediaId: media.id,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    };
    const path = `${base()}/recordings`;
    await auth('post', path)
      .send({ ...input, shareWithFamily: false })
      .expect(400);
    await auth('post', path)
      .send({ ...input, mediaId: other.id })
      .expect(404);
    await auth('post', path)
      .send({ ...input, mediaId: sample.id })
      .expect(404);
    recording = (await auth('post', path).send(input).expect(201)).body;
    expect((await auth('post', path).send(input).expect(201)).body.id).toBe(
      recording.id,
    );
    const listed = (await auth('get', path, member).expect(200)).body;
    expect(listed).toHaveLength(1);
    expect(listed[0].mediaId).toBe(media.id);
    const content = await auth(
      'get',
      `/media/${media.id}/content`,
      member,
    ).expect(200);
    expect(content.body).toEqual(wav());
    await auth('get', path, outsider).expect(404);
    await auth('get', `/media/${media.id}/content`, outsider).expect(404);
    await auth('delete', `/story-recordings/${recording.id}`, member).expect(
      404,
    );
    await auth('delete', `/media/${media.id}`).expect(204);
    expect((await auth('get', path).expect(200)).body).toHaveLength(0);
    await auth('delete', `/story-recordings/${recording.id}`).expect(204);
  });
  it('rejects progress and completion when the story text changes', async () => {
    const current = (await start().expect(201)).body;
    await ctx.source.query(
      "UPDATE story_sentences SET text=text||' 변경' WHERE story_id=$1 AND sentence_id='s1'",
      [story],
    );
    await auth('put', `/reading-sessions/${current.id}/progress`)
      .send({
        version: 1,
        position: 3,
        elapsedSeconds: 60,
        idempotencyKey: randomUUID(),
      })
      .expect(409);
    await auth('post', `/reading-sessions/${current.id}/completions`)
      .send({ reaction: '즐거워요' })
      .expect(409);
  });
});
