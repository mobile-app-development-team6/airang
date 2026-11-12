import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
describe('public review schema separation and author-only preview', () => {
  let ctx, owner, outsider, family, activity, review;
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  beforeAll(async () => {
    ctx = await createApiContext('reviewmodel');
    owner = await ctx.user('owner');
    outsider = await ctx.user('outsider');
    family = (
      await auth('post', '/families')
        .send({ name: 'Private family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const child = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Private child',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    activity = (
      await auth('post', `/families/${family.id}/activities`)
        .send({
          kind: 'outing',
          childId: child.id,
          title: 'Private outing',
          memo: 'Private memo',
          durationSeconds: 62,
          reaction: '즐거워요',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    [review] = await ctx.source.query(
      "INSERT INTO public_reviews(family_id,source_activity_id,author_id,creation_key,creation_hash,title,body,age_band) VALUES($1,$2,$3,$4,$5,'Public title','Public text','3-5') RETURNING id",
      [family.id, activity.id, owner.id, randomUUID(), '0'.repeat(64)],
    );
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('defaults sharing off and keeps private metadata outside the public preview whitelist', async () => {
    const policy = (
      await auth('get', `/families/${family.id}/review-policy`).expect(200)
    ).body;
    expect(policy.enabled).toBe(false);
    await request(ctx.http).get('/api/v1/public/reviews').expect(503);
    expect(policy.explicitConsentRequired).toBe(true);
    expect(
      (
        await auth('post', `/reviews/${review.id}/publish`)
          .send({ version: 1, consent: true })
          .expect(503)
      ).body.code,
    ).toBe('PUBLIC_SHARING_DISABLED');
    const preview = (
      await auth('get', `/reviews/${review.id}/preview`).expect(200)
    ).body;
    expect(preview.publicPreview).toEqual({
      title: 'Public title',
      body: 'Public text',
      neighborhood: '',
      ageBand: '3-5',
      authorAlias: '나들이 이웃',
    });
    expect(JSON.stringify(preview)).not.toMatch(
      /Private|family_id|author_id|source_activity_id/,
    );
    await auth('get', `/reviews/${review.id}/preview`, outsider).expect(404);
    await auth('get', `/families/${family.id}/review-policy`, outsider).expect(
      404,
    );
    expect(
      (
        await auth(
          'get',
          `/families/${family.id}/activities/${activity.id}`,
        ).expect(200)
      ).body.memo,
    ).toBe('Private memo');
  });
  it('enforces publication consent and a single active review per source in PostgreSQL', async () => {
    await expect(
      ctx.source.query(
        "UPDATE public_reviews SET state='published' WHERE id=$1",
        [review.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      ctx.source.query(
        "INSERT INTO public_reviews(family_id,source_activity_id,author_id,creation_key,creation_hash,age_band) VALUES($1,$2,$3,$4,$5,'3-5')",
        [family.id, activity.id, owner.id, randomUUID(), '0'.repeat(64)],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      ctx.source.query('UPDATE public_reviews SET family_id=$2 WHERE id=$1', [
        review.id,
        randomUUID(),
      ]),
    ).rejects.toMatchObject({ code: '23503' });
  });
  it('withdraws public copies when the private source is deleted without deleting unrelated private records', async () => {
    await auth(
      'delete',
      `/families/${family.id}/activities/${activity.id}?version=1`,
    ).expect(204);
    const [row] = await ctx.source.query(
      'SELECT state,title,body FROM public_reviews WHERE id=$1',
      [review.id],
    );
    expect(row).toEqual({ state: 'withdrawn', title: '', body: '' });
    expect(
      await ctx.source.query('SELECT id FROM activities WHERE id=$1', [
        activity.id,
      ]),
    ).toHaveLength(1);
    await ctx.source.query('DELETE FROM activities WHERE id=$1', [activity.id]);
    expect(
      (
        await ctx.source.query(
          'SELECT source_activity_id FROM public_reviews WHERE id=$1',
          [review.id],
        )
      )[0].source_activity_id,
    ).toBeNull();
  });
});
