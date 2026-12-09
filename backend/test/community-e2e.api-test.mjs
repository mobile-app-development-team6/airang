import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { communityContext } from './support/community-context.mjs';
describe('complete community flow over a live TCP API with real PostgreSQL and files', () => {
  let ctx, base, photo, moderator;
  const api = async (method, path, body, user = ctx?.owner) => {
    const response = await fetch(`${base}/api/v1${path}`, {
      method: method.toUpperCase(),
      headers: {
        ...(user ? { authorization: `Bearer ${user.token}` } : {}),
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  beforeAll(async () => {
    ctx = await communityContext('communitye2e');
    // The shared context already listens on a loopback port.
    base = `http://127.0.0.1:${ctx.http.address().port}`;
    photo = await ctx.upload();
    moderator = await ctx.user('moderator');
    await ctx.source.query('INSERT INTO community_admins(user_id) VALUES($1)', [
      moderator.id,
    ]);
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('runs private outing → preview → consent → feed → helpful → report → hide/restore → edit/delete', async () => {
    const original = await api(
      'post',
      `/families/${ctx.family.id}/activities`,
      {
        kind: 'outing',
        childId: ctx.child.id,
        title: '비공개 가족 나들이',
        memo: '비공개 가족 메모',
        durationSeconds: 62,
        reaction: '즐거워요',
        photoMediaIds: [photo.id],
        idempotencyKey: randomUUID(),
      },
    );
    expect(original.status).toBe(201);
    const draft = await api(
      'post',
      `/families/${ctx.family.id}/review-drafts`,
      {
        activityId: original.body.id,
        title: '즐거운 공원 산책',
        body: '그늘이 있어 쉬기 좋았어요.',
        neighborhood: '서교동',
        photoMediaIds: [photo.id],
        idempotencyKey: randomUUID(),
      },
    );
    expect(draft.status).toBe(201);
    const id = draft.body.id;
    const preview = await api('get', `/reviews/${id}/preview`);
    expect(preview.body.state).toBe('draft');
    expect(preview.body.selectedImageCount).toBe(1);
    expect(
      (
        await api('post', `/reviews/${id}/publish`, {
          version: 1,
          consent: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api('post', `/reviews/${id}/publish`, {
          version: 1,
          consent: true,
          imageConsent: true,
        })
      ).status,
    ).toBe(200);
    let detail = await api('get', `/public/reviews/${id}`, undefined, null);
    expect(detail.status).toBe(200);
    expect(detail.body.ageBand).toBe('3-5');
    const image = detail.body.images[0];
    const serialized = JSON.stringify(detail.body);
    for (const value of [
      ctx.owner.id,
      ctx.family.id,
      ctx.child.id,
      photo.id,
      original.body.id,
      '비공개아이',
      '비공개 가족 메모',
    ])
      expect(serialized).not.toContain(value);
    const likes = await Promise.all([
      api('put', `/reviews/${id}/helpful`, undefined, ctx.reader),
      api('put', `/reviews/${id}/helpful`, undefined, ctx.reader),
    ]);
    expect(likes.map((r) => r.status)).toEqual([204, 204]);
    expect(
      (await api('get', `/public/reviews/${id}`, undefined, null)).body
        .helpfulCount,
    ).toBe(1);
    const reported = await api(
      'post',
      `/reviews/${id}/reports`,
      { reason: 'unsafe', details: '안전 안내 확인 요청' },
      ctx.reader,
    );
    expect(reported.status).toBe(201);
    expect(
      (await api('get', '/admin/reports', undefined, ctx.reader)).status,
    ).toBe(403);
    expect(
      (
        await api(
          'patch',
          `/admin/reviews/${id}/moderation`,
          { action: 'hide', version: 2, reason: '안전 안내 검토' },
          moderator,
        )
      ).status,
    ).toBe(200);
    expect(
      (await api('get', `/public/reviews/${id}`, undefined, null)).status,
    ).toBe(404);
    expect((await fetch(`${base}${image.url}`)).status).toBe(404);
    expect(
      (
        await api(
          'patch',
          `/admin/reviews/${id}/moderation`,
          { action: 'restore', version: 3, reason: '공개 범위와 안내 확인' },
          moderator,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await api(
          'patch',
          `/admin/reports/${reported.body.id}`,
          { state: 'resolved', version: 1, note: '검토 완료' },
          moderator,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await api('patch', `/reviews/${id}`, {
          version: 4,
          title: '산책 정보 수정',
          body: '편안하게 쉬었어요.',
          neighborhood: '마포구',
          consent: true,
        })
      ).status,
    ).toBe(200);
    detail = await api('get', `/public/reviews/${id}`, undefined, null);
    expect(detail.body.neighborhood).toBe('마포구');
    expect(
      (
        await api(
          'get',
          '/public/reviews?neighborhood=마포구&ageBand=3-5',
          undefined,
          null,
        )
      ).body.items.map((r) => r.id),
    ).toEqual([id]);
    expect(
      (
        await api(
          'get',
          `/families/${ctx.family.id}/activities/${original.body.id}`,
          undefined,
          ctx.reader,
        )
      ).status,
    ).toBe(404);
    expect((await api('delete', `/reviews/${id}?version=5`)).status).toBe(204);
    expect(
      (await api('get', `/public/reviews/${id}`, undefined, null)).status,
    ).toBe(404);
    expect((await fetch(`${base}${image.url}`)).status).toBe(404);
    expect(
      (
        await api(
          'get',
          `/families/${ctx.family.id}/activities/${original.body.id}`,
        )
      ).body,
    ).toEqual(original.body);
  });
  it('erases all family originals and public copies on account deletion while retaining unrelated users', async () => {
    const post = await ctx.publish({ photos: [photo.id] });
    expect(
      (await api('get', `/public/reviews/${post.id}`, undefined, null)).status,
    ).toBe(200);
    const removed = await api('delete', '/users/me', {
      password: 'test-password-only-123',
      confirm: true,
    });
    expect(removed.status).toBe(202);
    expect(removed.body.state).toBe('completed');
    expect(await readdir(ctx.mediaRoot)).toEqual([]);
    expect((await api('get', '/users/me')).status).toBe(401);
    expect((await api('get', '/users/me', undefined, ctx.reader)).status).toBe(
      200,
    );
    expect(
      (await api('get', `/public/reviews/${post.id}`, undefined, null)).status,
    ).toBe(404);
    expect(
      await ctx.source.query('SELECT id FROM families WHERE id=$1', [
        ctx.family.id,
      ]),
    ).toHaveLength(0);
  });
  it('keeps publication disabled by default while allowing private outings and drafts', async () => {
    const disabled = await communityContext('communityoff', false);
    try {
      const original = (
        await disabled
          .auth('post', `/families/${disabled.family.id}/activities`)
          .send({
            kind: 'outing',
            childId: disabled.child.id,
            title: '비공개 나들이',
            durationSeconds: 62,
            reaction: '즐거워요',
            idempotencyKey: randomUUID(),
          })
          .expect(201)
      ).body;
      const draft = (
        await disabled
          .auth('post', `/families/${disabled.family.id}/review-drafts`)
          .send({
            activityId: original.id,
            title: '공원 후기',
            body: '그늘이 좋았어요.',
            neighborhood: '서교동',
            idempotencyKey: randomUUID(),
          })
          .expect(201)
      ).body;
      await disabled
        .auth('post', `/reviews/${draft.id}/publish`)
        .send({ version: 1, consent: true })
        .expect(503);
      await disabled.auth('get', '/public/reviews').expect(503);
      await disabled
        .auth(
          'get',
          `/families/${disabled.family.id}/activities/${original.id}`,
        )
        .expect(200);
    } finally {
      await disabled.close();
    }
  });
});
