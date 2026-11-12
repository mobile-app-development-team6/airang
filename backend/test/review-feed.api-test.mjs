import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { communityContext } from './support/community-context.mjs';
import { randomUUID } from 'node:crypto';
describe('anonymous public feed, stable cursors and gated copies', () => {
  let ctx, reviews, photo, publicImage;
  const get = (path) => request(ctx.http).get(`/api/v1/public${path}`);
  beforeAll(async () => {
    ctx = await communityContext('feed');
    photo = await ctx.upload();
    reviews = [
      await ctx.publish({ photos: [photo.id] }),
      await ctx.publish({ neighborhood: '마포구' }),
      await ctx.publish(),
    ];
    await ctx.source.query(
      "UPDATE public_reviews SET published_at='2026-11-01T00:00:00.123Z'",
    );
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('returns only approved fields with coarse filters and no family/child/author identifiers', async () => {
    const feed = (
      await get('/reviews?neighborhood=서교동&ageBand=3-5').expect(200)
    ).body;
    expect(feed.items).toHaveLength(2);
    const json = JSON.stringify(feed);
    for (const privateValue of [
      ctx.family.id,
      ctx.child.id,
      ctx.owner.id,
      photo.id,
      '비공개아이',
      '비공개 메모',
      'private-owner',
      'birthDate',
      'storage_key',
    ])
      expect(json).not.toContain(privateValue);
    const detail = (await get(`/reviews/${reviews[0].id}`).expect(200)).body;
    expect(detail.authorAlias).toBe('나들이 이웃');
    publicImage = detail.images[0];
    expect(publicImage.id).not.toBe(photo.id);
    expect(
      (await get('/reviews?ageBand=0-2').expect(200)).body.items,
    ).toHaveLength(0);
    await get('/reviews?ageBand=4').expect(400);
    await get('/reviews?limit=101').expect(400);
    await get('/reviews?cursor=bad').expect(400);
  });
  it('pages equal timestamps exactly once without offset duplicates', async () => {
    const seen = [];
    let cursor;
    for (let i = 0; i < 4; i++) {
      const page = (
        await get(
          `/reviews?limit=1${cursor ? `&cursor=${cursor}` : ''}`,
        ).expect(200)
      ).body;
      seen.push(...page.items.map((r) => r.id));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(new Set(seen).size).toBe(3);
    expect(seen).toHaveLength(3);
  });
  it('serves a sanitized public copy while the original stays private', async () => {
    const image = await request(ctx.http).get(publicImage.url).expect(200);
    expect(image.headers['content-type']).toMatch(/image\/webp/);
    expect(image.headers['cache-control']).toBe('no-store');
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    await request(ctx.http)
      .get(`/api/v1/media/${photo.id}/content`)
      .expect(401);
    await get(`/review-images/${photo.id}`).expect(404);
    await ctx.auth('get', `/media/${photo.id}/content`, ctx.reader).expect(404);
  });
  it('hides nonpublic states and withdraws content immediately on private source deletion', async () => {
    await ctx.source.query(
      "UPDATE public_reviews SET state='hidden' WHERE id=$1",
      [reviews[1].id],
    );
    await get(`/reviews/${reviews[1].id}`).expect(404);
    await ctx
      .auth(
        'delete',
        `/families/${ctx.family.id}/activities/${reviews[0].activity.id}?version=1`,
      )
      .expect(204);
    await get(`/reviews/${reviews[0].id}`).expect(404);
    await request(ctx.http).get(publicImage.url).expect(404);
    expect(
      (await get('/reviews').expect(200)).body.items.map((r) => r.id),
    ).toEqual([reviews[2].id]);
  });
  it('withdraws every published review when its author leaves the family', async () => {
    const invite = (
      await ctx
        .auth('post', `/families/${ctx.family.id}/invites`)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await ctx
      .auth('post', '/invites/accept', ctx.reader)
      .send({ token: invite.token })
      .expect(200);
    await ctx
      .auth('patch', `/families/${ctx.family.id}/members/${ctx.reader.id}`)
      .send({ role: 'owner' })
      .expect(204);
    await ctx
      .auth(
        'delete',
        `/families/${ctx.family.id}/members/${ctx.owner.id}`,
        ctx.reader,
      )
      .expect(204);
    expect((await get('/reviews').expect(200)).body.items).toHaveLength(0);
    const [row] = await ctx.source.query(
      'SELECT state FROM public_reviews WHERE id=$1',
      [reviews[2].id],
    );
    expect(row.state).toBe('withdrawn');
  });
});
