import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { communityContext } from './support/community-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { randomUUID } from 'node:crypto';
describe('helpful uniqueness, author edits and withdrawal', () => {
  let ctx, review, photo, version;
  const publicGet = () =>
    request(ctx.http).get(`/api/v1/public/reviews/${review.id}`);
  beforeAll(async () => {
    ctx = await communityContext('interactions');
    photo = await ctx.upload();
    review = await ctx.publish({ photos: [photo.id] });
    version = 2;
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('keeps personal reaction reads disabled when public sharing is off', async () => {
    const disabled = await communityContext('helpfuloff', false);
    try {
      const r = await disabled
        .auth('get', `/reviews/${randomUUID()}/helpful`, disabled.reader)
        .expect(503);
      expect(r.body.code).toBe('PUBLIC_SHARING_DISABLED');
    } finally {
      await disabled.close();
    }
  });
  it('persists one helpful mark across concurrent submissions and rejects self marks', async () => {
    const path = `/reviews/${review.id}/helpful`;
    await request(ctx.http).get(`/api/v1${path}`).expect(401);
    expect((await ctx.auth('get', path, ctx.reader).expect(200)).body).toEqual({
      reviewId: review.id,
      helpful: false,
      helpfulCount: 0,
    });
    await request(ctx.http).put(`/api/v1${path}`).expect(401);
    await ctx.auth('put', path).expect(403);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => ctx.auth('put', path, ctx.reader)),
    );
    expect(results.every((r) => r.status === 204)).toBe(true);
    expect((await publicGet().expect(200)).body.helpfulCount).toBe(1);
    const login = await request(ctx.http)
      .post('/api/v1/auth/login')
      .send({ email: ctx.reader.email, password: 'test-password-only-123' })
      .expect(200);
    const restored = await request(ctx.http)
      .get(`/api/v1${path}`)
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);
    assertResponse(ctx.swagger, 'get', `/api/v1${path}`, restored);
    expect(restored.headers['cache-control']).toBe('private, no-store');
    expect(restored.body).toEqual({
      reviewId: review.id,
      helpful: true,
      helpfulCount: 1,
    });
    expect((await ctx.auth('get', path).expect(200)).body.helpful).toBe(false);
    expect((await publicGet().expect(200)).body).not.toHaveProperty('helpful');
    expect(
      await ctx.source.query(
        'SELECT * FROM review_helpful WHERE review_id=$1',
        [review.id],
      ),
    ).toHaveLength(1);
    const removed = await Promise.all(
      Array.from({ length: 5 }, () => ctx.auth('delete', path, ctx.reader)),
    );
    expect(removed.every((r) => r.status === 204)).toBe(true);
    expect((await publicGet().expect(200)).body.helpfulCount).toBe(0);
    expect((await ctx.auth('get', path, ctx.reader).expect(200)).body).toEqual({
      reviewId: review.id,
      helpful: false,
      helpfulCount: 0,
    });
  });
  it('lists only the caller own reviews and rejects edits by public readers or forged fields', async () => {
    expect(
      (await ctx.auth('get', '/users/me/reviews').expect(200)).body.items.map(
        (r) => r.id,
      ),
    ).toEqual([review.id]);
    expect(
      (await ctx.auth('get', '/users/me/reviews', ctx.reader).expect(200)).body
        .items,
    ).toHaveLength(0);
    const input = {
      version,
      title: '나들이 정보 수정',
      body: '조용하게 산책했어요.',
      neighborhood: '마포구',
      consent: true,
    };
    await ctx
      .auth('patch', `/reviews/${review.id}`, ctx.reader)
      .send(input)
      .expect(404);
    await ctx
      .auth('patch', `/reviews/${review.id}`)
      .send({ ...input, authorId: ctx.reader.id })
      .expect(400);
    await ctx
      .auth('patch', `/reviews/${review.id}`)
      .send({ ...input, title: ' ' })
      .expect(400);
    await ctx
      .auth('patch', `/reviews/${review.id}`)
      .send({ ...input, body: '비공개아이와 산책' })
      .expect(400);
  });
  it('uses optimistic versions for concurrent edits and preserves the original record', async () => {
    const input = {
      version,
      title: '나들이 정보 수정',
      body: '조용하게 산책했어요.',
      neighborhood: '마포구',
      consent: true,
    };
    const results = await Promise.all([
      ctx.auth('patch', `/reviews/${review.id}`).send(input),
      ctx.auth('patch', `/reviews/${review.id}`).send(input),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    version = 3;
    const result = (await publicGet().expect(200)).body;
    expect(result.title).toBe(input.title);
    expect(result.neighborhood).toBe('마포구');
    expect(result.images).toHaveLength(1);
    expect(
      (
        await ctx
          .auth(
            'get',
            `/families/${ctx.family.id}/activities/${review.activity.id}`,
          )
          .expect(200)
      ).body,
    ).toEqual(review.activity);
  });
  it('deletes only the public snapshot, hides its image immediately and supports safe retries', async () => {
    const image = (await publicGet().expect(200)).body.images[0];
    await ctx
      .auth('delete', `/reviews/${review.id}?version=${version}`, ctx.reader)
      .expect(404);
    await ctx.auth('delete', `/reviews/${review.id}?version=2`).expect(409);
    await ctx
      .auth('delete', `/reviews/${review.id}?version=${version}`)
      .expect(204);
    await ctx
      .auth('delete', `/reviews/${review.id}?version=${version}`)
      .expect(204);
    await publicGet().expect(404);
    await ctx
      .auth('get', `/reviews/${review.id}/helpful`, ctx.reader)
      .expect(404);
    await request(ctx.http).get(image.url).expect(404);
    await ctx.auth('get', `/media/${photo.id}/content`).expect(200);
    expect(
      (
        await ctx
          .auth(
            'get',
            `/families/${ctx.family.id}/activities/${review.activity.id}`,
          )
          .expect(200)
      ).body,
    ).toEqual(review.activity);
    await ctx
      .auth('put', `/reviews/${review.id}/helpful`, ctx.reader)
      .expect(404);
    await ctx
      .auth('delete', `/reviews/${review.id}/helpful`, ctx.reader)
      .expect(204);
    expect(
      (await ctx.auth('get', `/reviews/${review.id}/preview`).expect(200)).body
        .state,
    ).toBe('deleted');
  });
});
