import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { communityContext } from './support/community-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';

describe('author recovery by source activity across devices while public sharing is disabled', () => {
  let c, activity, memberActivity, photos, payload, reviewId, device;
  const path = () =>
    `/families/${c.family.id}/activities/${activity.id}/review`;
  const lookup = (user = device) =>
    c
      .auth('get', path(), user)
      .expect((res) =>
        assertResponse(c.swagger, 'get', '/api/v1' + path(), res),
      );
  beforeAll(async () => {
    c = await communityContext('reviewrecovery', false);
    const invite = (
      await c
        .auth('post', `/families/${c.family.id}/invites`)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await c
      .auth('post', '/invites/accept', c.reader)
      .send({ token: invite.token })
      .expect(200);
    photos = [await c.upload(), await c.upload()];
    activity = (
      await c
        .auth('post', `/families/${c.family.id}/activities`)
        .send({
          kind: 'outing',
          childId: c.child.id,
          title: 'Private activity',
          memo: 'Private memo',
          durationSeconds: 120,
          reaction: '즐거워요',
          photoMediaIds: photos.map((p) => p.id),
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    payload = {
      activityId: activity.id,
      title: '산책 후기',
      body: '그늘에서 쉬기 좋았어요.',
      neighborhood: '동작구',
      photoMediaIds: photos.map((p) => p.id).reverse(),
      idempotencyKey: randomUUID(),
    };
    const login = (
      await request(c.http)
        .post('/api/v1/auth/login')
        .send({ email: c.owner.email, password: 'test-password-only-123' })
        .expect(200)
    ).body;
    device = { token: login.accessToken };
    expect(device.token).not.toBe(c.owner.token);
  });
  afterAll(async () => {
    await c?.close();
  });

  it('returns null for an owned activity without a review, and validates auth, UUID and resource access', async () => {
    expect((await lookup().expect(200)).body).toEqual({ review: null });
    await request(c.http)
      .get('/api/v1' + path())
      .expect(401);
    await c
      .auth('get', `/families/${c.family.id}/activities/invalid/review`)
      .expect(400);
    await c
      .auth('get', `/families/${c.family.id}/activities/${randomUUID()}/review`)
      .expect(404);
    await c
      .auth('get', `/families/${randomUUID()}/activities/${activity.id}/review`)
      .expect(404);
    const memory = (
      await c
        .auth('post', `/families/${c.family.id}/activities`)
        .send({
          kind: 'memory',
          childId: c.child.id,
          title: 'Private memory',
          durationSeconds: 120,
          reaction: '즐거워요',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    await c
      .auth('get', `/families/${c.family.id}/activities/${memory.id}/review`)
      .expect(404);
  });
  it('recovers an acknowledged-on-server draft after response loss and changed retry without creating another review', async () => {
    // The second device has no first-request key, body or returned review ID.
    await c
      .auth('post', `/families/${c.family.id}/review-drafts`)
      .send(payload)
      .expect(201);
    const duplicate = await c
      .auth('post', `/families/${c.family.id}/review-drafts`)
      .send({ ...payload, body: '바꾼 문안', idempotencyKey: randomUUID() })
      .expect(409);
    expect(duplicate.body.code).toBe('REVIEW_ALREADY_EXISTS');
    const conflict = await c
      .auth('post', `/families/${c.family.id}/review-drafts`)
      .send({ ...payload, body: '바뀐 문안' })
      .expect(409);
    expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');
    const result = await lookup().expect(200);
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(result.body.review).toEqual({
      id: expect.any(String),
      state: 'draft',
      version: 1,
      title: payload.title,
      body: payload.body,
      neighborhood: payload.neighborhood,
      photoMediaIds: payload.photoMediaIds,
    });
    reviewId = result.body.review.id;
    expect(
      (
        await c
          .auth('post', `/families/${c.family.id}/review-drafts`)
          .send(payload)
          .expect(201)
      ).body,
    ).toEqual({ id: reviewId });
    expect((await c.source.query('SELECT id FROM public_reviews')).length).toBe(
      1,
    );
    expect(
      (
        await c
          .auth('get', `/families/${c.family.id}/review-policy`)
          .expect(200)
      ).body.enabled,
    ).toBe(false);
  });
  it('continues editing with the recovered version and rejects a stale simultaneous device update', async () => {
    const input = {
      version: 1,
      title: payload.title,
      body: '수정한 문안',
      neighborhood: payload.neighborhood,
      consent: true,
    };
    const results = await Promise.all([
      c.auth('patch', `/reviews/${reviewId}`, device).send(input),
      c
        .auth('patch', `/reviews/${reviewId}`)
        .send({ ...input, body: '다른 기기의 문안' }),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const winner = results.find((r) => r.status === 200).body;
    expect((await lookup().expect(200)).body.review).toMatchObject({
      id: reviewId,
      version: 2,
      state: 'draft',
      body: winner.publicPreview.body,
      photoMediaIds: payload.photoMediaIds,
    });
  });
  it('does not expose another author to a member or even the family owner', async () => {
    await lookup(c.reader).expect(404);
    const theirs = (
      await c
        .auth('post', `/families/${c.family.id}/activities`, c.reader)
        .send({
          kind: 'outing',
          childId: c.child.id,
          title: 'Member private activity',
          durationSeconds: 120,
          reaction: '즐거워요',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    memberActivity = theirs;
    await c
      .auth('post', `/families/${c.family.id}/review-drafts`, c.reader)
      .send({
        ...payload,
        activityId: theirs.id,
        photoMediaIds: [],
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    await c
      .auth('get', `/families/${c.family.id}/activities/${theirs.id}/review`)
      .expect(404);
    const outsider = await c.user('outsider');
    await lookup(outsider).expect(404);
  });
  it('returns null for deleted or withdrawn reviews and never revives them, but identifies a hidden review', async () => {
    await c.auth('delete', `/reviews/${reviewId}?version=2`).expect(204);
    expect((await lookup().expect(200)).body).toEqual({ review: null });
    const fresh = (
      await c
        .auth('post', `/families/${c.family.id}/review-drafts`)
        .send({ ...payload, idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    expect(fresh.id).not.toBe(reviewId);
    await c.source.query(
      "UPDATE public_reviews SET state='hidden' WHERE id=$1",
      [fresh.id],
    );
    expect((await lookup().expect(200)).body.review.state).toBe('hidden');
    await c
      .auth('patch', `/reviews/${fresh.id}`)
      .send({
        version: 1,
        title: payload.title,
        body: payload.body,
        neighborhood: payload.neighborhood,
        consent: true,
      })
      .expect(409);
    await c.source.query(
      "UPDATE public_reviews SET state='withdrawn',title='',body='',neighborhood='' WHERE id=$1",
      [fresh.id],
    );
    expect((await lookup().expect(200)).body).toEqual({ review: null });
    expect(
      (
        await c.source.query('SELECT state FROM public_reviews WHERE id=$1', [
          fresh.id,
        ])
      )[0].state,
    ).toBe('withdrawn');
  });
  it('rejects a deleted source activity and a former member on the new device', async () => {
    await c
      .auth(
        'delete',
        `/families/${c.family.id}/activities/${activity.id}?version=${activity.version}`,
      )
      .expect(204);
    await lookup().expect(404);
    await c.source.query(
      'DELETE FROM family_members WHERE family_id=$1 AND user_id=$2',
      [c.family.id, c.reader.id],
    );
    await c
      .auth(
        'get',
        `/families/${c.family.id}/activities/${memberActivity.id}/review`,
        c.reader,
      )
      .expect(404);
  });
});
