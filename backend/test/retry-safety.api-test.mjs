import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { seedCatalog } from '../dist/content/catalog-seed.js';
import { MediaService } from '../dist/media/media.service.js';

/**
 * What a client sees when it sends something again: a new take of a sentence,
 * a request whose result was deleted meanwhile, a consent it already saved,
 * and the reads it repeats after every save.
 */
function wav(seconds) {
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
const story = '20000000-0000-4000-8000-000000000001';
const documents = [
  {
    id: 'terms',
    title: '이용약관',
    version: 'test-1',
    url: 'https://example.test/terms',
    required: true,
  },
  {
    id: 'privacy',
    title: '개인정보 안내',
    version: 'test-1',
    url: 'https://example.test/privacy',
    required: true,
  },
  {
    id: 'marketing',
    title: '선택 안내',
    version: 'test-1',
    url: 'https://example.test/marketing',
    required: false,
  },
];

describe('sending the same thing again', () => {
  let ctx, user, partner, family, child;
  const api = (method, path, who = user) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${who.token}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
  const upload = async (purpose, seconds, who = user) =>
    (
      await api('post', `/families/${family.id}/media`, who)
        .field('purpose', purpose)
        .field('idempotencyKey', randomUUID())
        .attach('file', wav(seconds), {
          filename: 'a.wav',
          contentType: 'audio/wav',
        })
        .expect(201)
    ).body;
  beforeAll(async () => {
    ctx = await createApiContext('retrysafety', {
      aiMode: 'mock',
      aiAdapter: new MockAiAdapter(),
      config: { AUTH_POLICY_DOCUMENTS: JSON.stringify(documents) },
    });
    await seedCatalog(ctx.source);
    user = await ctx.user('parent');
    partner = await ctx.user('partner');
    family = (
      await api('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const invite = (
      await api('post', `/families/${family.id}/invites`)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await api('post', '/invites/accept', partner)
      .send({ token: invite.token })
      .expect(200);
    child = (
      await api('post', `/families/${family.id}/children`)
        .send({
          nickname: '지우',
          birthDate: '2023-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('a new take of a sentence replaces the earlier one instead of standing beside it', async () => {
    const path = `/families/${family.id}/stories/${story}/recordings`;
    const share = async (media, sentenceId, who = user) =>
      (
        await api('post', path, who)
          .send({
            sentenceId,
            mediaId: media.id,
            shareWithFamily: true,
            idempotencyKey: randomUUID(),
          })
          .expect(201)
      ).body;
    const first = await upload('recording', 1);
    const other = await upload('recording', 1);
    const theirs = await upload('recording', 1, partner);
    const old = await share(first, 's1');
    await share(other, 's2');
    await share(theirs, 's1', partner);

    const second = await upload('recording', 2);
    const take = await share(second, 's1');
    const listed = (await api('get', path, partner).expect(200)).body;
    // One per person and sentence; the partner's and the other sentence stay.
    expect(listed).toHaveLength(3);
    expect(
      listed.filter((r) => r.recordedBy === user.id && r.sentenceId === 's1'),
    ).toEqual([expect.objectContaining({ id: take.id, mediaId: second.id })]);
    expect(listed.map((r) => r.id)).not.toContain(old.id);
    // Newest first.
    expect(listed[0].id).toBe(take.id);
    // The replaced file is out of reach at once and removed by the sweep.
    await api('get', `/media/${first.id}`).expect(404);
    await api('get', `/media/${other.id}`).expect(200);
    await api('get', `/media/${theirs.id}`).expect(200);
    expect(await ctx.app.get(MediaService).processPendingDeletions()).toEqual({
      attempted: 1,
      remaining: 0,
    });
    // Removing a take that was already replaced is still a success.
    await api('delete', `/story-recordings/${old.id}`).expect(204);
  });

  it('answers a replayed create whose result was deleted with ALREADY_DELETED, not as a changed request', async () => {
    const record = {
      childId: child.id,
      kind: 'memory',
      title: '산책',
      durationSeconds: 600,
      reaction: '즐거워요',
      idempotencyKey: randomUUID(),
    };
    const path = `/families/${family.id}/activities`;
    const saved = (await api('post', path).send(record).expect(201)).body;
    expect((await api('post', path).send(record).expect(201)).body.id).toBe(
      saved.id,
    );
    expect(
      (
        await api('post', path)
          .send({ ...record, title: '다른 제목' })
          .expect(409)
      ).body.code,
    ).toBe('IDEMPOTENCY_CONFLICT');
    await api('delete', `${path}/${saved.id}?version=${saved.version}`).expect(
      204,
    );
    expect((await api('post', path).send(record).expect(409)).body.code).toBe(
      'ALREADY_DELETED',
    );
    // Nothing came back, and a new key creates a new record.
    expect((await api('get', path).expect(200)).body.items).toHaveLength(0);
    await api('post', path)
      .send({ ...record, idempotencyKey: randomUUID() })
      .expect(201);

    const sample = await upload('voice', 60);
    const enroll = {
      sampleMediaId: sample.id,
      consent: true,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    };
    const voice = (
      await api('post', `/families/${family.id}/voices`)
        .send(enroll)
        .expect(202)
    ).body;
    expect(
      (await api('delete', `/voices/${voice.id}`).expect(200)).body.state,
    ).toBe('deleted');
    expect(
      (
        await api('post', `/families/${family.id}/voices`)
          .send(enroll)
          .expect(409)
      ).body.code,
    ).toBe('ALREADY_DELETED');
  });

  it('saving a consent that is already the latest decision adds nothing to the history', async () => {
    const decide = (marketing) =>
      api('post', '/users/me/consents').send({
        consents: [
          { policyId: 'terms', version: 'test-1', accepted: true },
          { policyId: 'privacy', version: 'test-1', accepted: true },
          { policyId: 'marketing', version: 'test-1', accepted: marketing },
        ],
      });
    const history = async () =>
      (await api('get', '/users/me/consents').expect(200)).body.items.map(
        (item) => `${item.policyId}:${item.accepted}`,
      );
    // Sign-up recorded both documents as accepted.
    const before = await history();
    // (Rows written by one request share a timestamp, so their order is not fixed.)
    expect([...before].sort()).toEqual([
      'marketing:true',
      'privacy:true',
      'terms:true',
    ]);
    // Only the decision that changed is added.
    expect((await decide(false).expect(200)).body.items).toHaveLength(4);
    // The same decision again, as after a lost response: no new rows.
    await decide(false).expect(200);
    await Promise.all([decide(false), decide(false)]);
    expect(await history()).toEqual([...before, 'marketing:false']);
    // A changed decision is recorded, and changing back is recorded too.
    await decide(true).expect(200);
    await decide(false).expect(200);
    expect((await history()).slice(before.length)).toEqual([
      'marketing:false',
      'marketing:true',
      'marketing:false',
    ]);
  });

  it('documents the refusals these routes really answer with', async () => {
    // Each call is held against the published document by api(); before, these statuses were missing from it.
    const unknown = 'A'.repeat(43);
    expect(
      (
        await api('post', '/invites/preview')
          .send({ token: unknown })
          .expect(404)
      ).body.code,
    ).toBe('FAMILY_NOT_FOUND');
    expect(
      (
        await api('post', '/invites/accept')
          .send({ token: unknown })
          .expect(404)
      ).body.code,
    ).toBe('FAMILY_NOT_FOUND');
    const clip = await upload('recording', 1);
    // A member who neither uploaded the file nor owns the family.
    expect(
      (await api('delete', `/media/${clip.id}`, partner).expect(403)).body.code,
    ).toBe('MEDIA_OWNER_REQUIRED');
    const supply = async (name) =>
      (
        await api('post', `/families/${family.id}/supplies`)
          .send({ name, available: true, idempotencyKey: randomUUID() })
          .expect(201)
      ).body;
    await supply('색종이');
    const crayon = await supply('크레용');
    expect(
      (
        await api('patch', `/families/${family.id}/supplies/${crayon.id}`)
          .send({ name: '색종이' })
          .expect(409)
      ).body.code,
    ).toBe('SUPPLY_EXISTS');
  });

  it('does not count the reads the app repeats after every save against the sign-in limit', async () => {
    for (let n = 0; n < 15; n++) {
      await api('get', '/users/me/auth-methods').expect(200);
      await api('get', '/users/me/consents').expect(200);
    }
    for (let n = 0; n < 15; n++)
      await request(ctx.http).get('/api/v1/auth/options').expect(200);
    // The limit on the sensitive routes of the same controller is unchanged.
    let limited = false;
    for (let n = 0; n < 11 && !limited; n++)
      limited =
        (await request(ctx.http).post('/api/v1/auth/google/challenges'))
          .status === 429;
    expect(limited).toBe(true);
  });
});
