import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { createApiContext } from './support/api-context.mjs';
describe('explicit public sharing, preview and separate image copies', () => {
  let ctx, owner, member, family, child, activity, photo, review;
  const key = randomUUID();
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const input = (extra = {}) => ({
    activityId: activity.id,
    title: '나들이 추천',
    body: '그늘이 있어 쉬기 좋았어요.',
    neighborhood: '서교동',
    photoMediaIds: [photo.id],
    idempotencyKey: key,
    ...extra,
  });
  const draft = (extra = {}, user = owner) =>
    auth('post', `/families/${family.id}/review-drafts`, user).send(
      input(extra),
    );
  beforeAll(async () => {
    ctx = await createApiContext('sharing', { publicSharing: true });
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    family = (
      await auth('post', '/families')
        .send({ name: 'PrivateFamily', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    child = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: '우리비밀아이',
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
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    photo = (
      await auth('post', `/families/${family.id}/media`)
        .field('purpose', 'image')
        .field('idempotencyKey', randomUUID())
        .attach('file', png, {
          filename: 'child-private.png',
          contentType: 'image/png',
        })
        .expect(201)
    ).body;
    activity = (
      await auth('post', `/families/${family.id}/activities`)
        .send({
          kind: 'outing',
          childId: child.id,
          title: '비공개 원본',
          memo: '비공개 메모',
          durationSeconds: 62,
          reaction: '즐거워요',
          photoMediaIds: [photo.id],
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('rejects private names, contact/address details, precise ages and forged public metadata', async () => {
    for (const body of [
      '우리비밀아이와 나들이',
      '010-1234-5678로 연락',
      'hello@example.test',
      '4살 아이와 방문',
      'https://example.test',
      '<script>bad</script>',
    ])
      await draft({ body }).expect(400);
    await draft({ neighborhood: '서교동 123-4' }).expect(400);
    await draft({ ageBand: '0-2' }).expect(400);
    await draft({}, member).expect(404);
  });
  it('creates a deduplicated author preview while preserving the family original', async () => {
    const results = await Promise.all([draft(), draft()]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    review = results[0].body;
    expect(results[1].body.id).toBe(review.id);
    await draft({ body: '다른 요청' }).expect(409);
    const preview = (
      await auth('get', `/reviews/${review.id}/preview`).expect(200)
    ).body;
    expect(preview.publicPreview.ageBand).toBe('3-5');
    expect(preview.state).toBe('draft');
    expect(JSON.stringify(preview)).not.toMatch(
      /우리비밀아이|비공개|birthDate|familyId|mediaId/,
    );
    await auth('get', `/reviews/${review.id}/preview`, member).expect(404);
    expect(
      (
        await auth(
          'get',
          `/families/${family.id}/activities/${activity.id}`,
        ).expect(200)
      ).body,
    ).toEqual(activity);
  });
  it('requires separate text and photo consent and stores a reencoded copy with a different key', async () => {
    const path = `/reviews/${review.id}/publish`;
    await auth('post', path)
      .send({ version: 1, consent: false, imageConsent: true })
      .expect(400);
    await auth('post', path).send({ version: 1, consent: true }).expect(400);
    await auth('post', path, member)
      .send({ version: 1, consent: true, imageConsent: true })
      .expect(404);
    const input = { version: 1, consent: true, imageConsent: true };
    const results = await Promise.all([
      auth('post', path).send(input),
      auth('post', path).send(input),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results[0].body.state).toBe('published');
    const images = await ctx.source.query(
      'SELECT * FROM public_review_images WHERE review_id=$1',
      [review.id],
    );
    expect(images).toHaveLength(1);
    expect(images[0].state).toBe('ready');
    const [original] = await ctx.source.query(
      'SELECT storage_key FROM media WHERE id=$1',
      [photo.id],
    );
    expect(images[0].storage_key).not.toBe(original.storage_key);
    const bytes = await readFile(join(ctx.mediaRoot, images[0].storage_key));
    expect((await sharp(bytes).metadata()).format).toBe('webp');
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();
    await auth('get', `/media/${photo.id}/content`).expect(200);
    expect(
      (
        await auth(
          'get',
          `/families/${family.id}/activities/${activity.id}`,
        ).expect(200)
      ).body,
    ).toEqual(activity);
  });
  it('withdraws publication and blocks republishing when the private image is removed', async () => {
    await auth('delete', `/media/${photo.id}`).expect(204);
    const [row] = await ctx.source.query(
      'SELECT state,body FROM public_reviews WHERE id=$1',
      [review.id],
    );
    expect(row).toEqual({ state: 'withdrawn', body: '' });
    await auth('post', `/reviews/${review.id}/publish`)
      .send({ version: 3, consent: true, imageConsent: true })
      .expect(409);
    expect(
      (
        await ctx.source.query(
          'SELECT state FROM public_review_images WHERE review_id=$1',
          [review.id],
        )
      )[0].state,
    ).toBe('deleting');
  });
});
