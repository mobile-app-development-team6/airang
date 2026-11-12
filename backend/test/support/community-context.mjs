import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { createApiContext } from './api-context.mjs';
export async function communityContext(prefix, enabled = true) {
  const ctx = await createApiContext(prefix, { publicSharing: enabled });
  try {
    const owner = await ctx.user('private-owner');
    const reader = await ctx.user('public-reader');
    const auth = (method, path, user = owner) =>
      request(ctx.http)
        [method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${user.token}`);
    const family = (
      await auth('post', '/families')
        .send({ name: 'PrivateFamily', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const child = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: '비공개아이',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    async function upload() {
      const png = await sharp({
        create: { width: 8, height: 8, channels: 3, background: 'white' },
      })
        .png()
        .toBuffer();
      return (
        await auth('post', `/families/${family.id}/media`)
          .field('purpose', 'image')
          .field('idempotencyKey', randomUUID())
          .attach('file', png, {
            filename: 'private-photo.png',
            contentType: 'image/png',
          })
          .expect(201)
      ).body;
    }
    async function publish({
      neighborhood = '서교동',
      photos = [],
      title = '산책 후기',
    } = {}) {
      const activity = (
        await auth('post', `/families/${family.id}/activities`)
          .send({
            kind: 'outing',
            childId: child.id,
            title: '비공개 원본',
            memo: '비공개 메모',
            durationSeconds: 62,
            reaction: '즐거워요',
            photoMediaIds: photos,
            idempotencyKey: randomUUID(),
          })
          .expect(201)
      ).body;
      const draft = (
        await auth('post', `/families/${family.id}/review-drafts`)
          .send({
            activityId: activity.id,
            title,
            body: '편하게 쉬기 좋았어요.',
            neighborhood,
            photoMediaIds: photos,
            idempotencyKey: randomUUID(),
          })
          .expect(201)
      ).body;
      await auth('post', `/reviews/${draft.id}/publish`)
        .send({ version: 1, consent: true, imageConsent: photos.length > 0 })
        .expect(200);
      return { ...draft, activity };
    }
    return { ...ctx, owner, reader, family, child, auth, upload, publish };
  } catch (error) {
    await ctx.close();
    throw error;
  }
}
