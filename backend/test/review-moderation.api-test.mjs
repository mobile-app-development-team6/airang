import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { communityContext } from './support/community-context.mjs';
describe('duplicate reports, server-owned admin privileges and audited moderation', () => {
  let ctx, review, photo, report, moderator, image;
  const get = () =>
    request(ctx.http).get(`/api/v1/public/reviews/${review.id}`);
  const reportInput = {
    reason: 'privacy',
    details: '공개 범위 확인이 필요합니다.',
  };
  beforeAll(async () => {
    ctx = await communityContext('moderation');
    moderator = await ctx.user('moderator');
    photo = await ctx.upload();
    review = await ctx.publish({ photos: [photo.id] });
    image = (await get().expect(200)).body.images[0];
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('does not accept client admin roles and never exposes private reports to normal users', async () => {
    await request(ctx.http).get('/api/v1/admin/reports').expect(401);
    await ctx
      .auth('get', '/admin/reports', ctx.reader)
      .set('X-Role', 'admin')
      .expect(403);
    await ctx
      .auth('post', `/reviews/${review.id}/reports`)
      .send(reportInput)
      .expect(403);
    await ctx
      .auth('post', `/reviews/${review.id}/reports`, ctx.reader)
      .send({ ...reportInput, role: 'admin' })
      .expect(400);
    await ctx
      .auth('post', `/reviews/${review.id}/reports`, ctx.reader)
      .send({ ...reportInput, reason: 'invalid' })
      .expect(400);
  });
  it('deduplicates concurrent reports in PostgreSQL and rejects a changed duplicate', async () => {
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        ctx
          .auth('post', `/reviews/${review.id}/reports`, ctx.reader)
          .send(reportInput),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    report = results[0].body;
    expect(results.every((r) => r.body.id === report.id)).toBe(true);
    expect(
      await ctx.source.query(
        'SELECT id FROM review_reports WHERE review_id=$1',
        [review.id],
      ),
    ).toHaveLength(1);
    await ctx
      .auth('post', `/reviews/${review.id}/reports`, ctx.reader)
      .send({ ...reportInput, reason: 'spam' })
      .expect(409);
    expect(JSON.stringify((await get().expect(200)).body)).not.toMatch(
      /report|details|reporter/i,
    );
    await ctx.source.query('INSERT INTO community_admins(user_id) VALUES($1)', [
      moderator.id,
    ]);
    const reports = (
      await ctx.auth('get', '/admin/reports?state=open', moderator).expect(200)
    ).body;
    expect(reports.items).toHaveLength(1);
    expect(reports.items[0].details).toBe(reportInput.details);
  });
  it('hides the review and its image without touching the private family source', async () => {
    await ctx
      .auth('patch', `/admin/reviews/${review.id}/moderation`)
      .send({ action: 'hide', version: 2, reason: '개인정보 검토' })
      .expect(403);
    const result = (
      await ctx
        .auth('patch', `/admin/reviews/${review.id}/moderation`, moderator)
        .send({ action: 'hide', version: 2, reason: '개인정보 검토' })
        .expect(200)
    ).body;
    expect(result.state).toBe('hidden');
    expect(result.version).toBe(3);
    await get().expect(404);
    await request(ctx.http).get(image.url).expect(404);
    await ctx.auth('get', `/media/${photo.id}/content`).expect(200);
    await ctx
      .auth(
        'get',
        `/families/${ctx.family.id}/activities/${review.activity.id}`,
      )
      .expect(200);
    await ctx
      .auth('patch', `/reviews/${review.id}`)
      .send({
        version: 3,
        title: '숨김 해제 시도',
        body: '본문',
        neighborhood: '서교동',
        consent: true,
      })
      .expect(409);
  });
  it('restores only eligible hidden content and resolves reports with persistent audit', async () => {
    await ctx
      .auth('patch', `/admin/reviews/${review.id}/moderation`, moderator)
      .send({ action: 'restore', version: 3, reason: '공개 동의와 원본 확인' })
      .expect(200);
    await get().expect(200);
    await request(ctx.http).get(image.url).expect(200);
    const resolution = {
      state: 'resolved',
      version: 1,
      note: '검토 후 처리 완료',
    };
    await ctx
      .auth('patch', `/admin/reports/${report.id}`, moderator)
      .send(resolution)
      .expect(200);
    await ctx
      .auth('patch', `/admin/reports/${report.id}`, moderator)
      .send(resolution)
      .expect(200);
    const audit = await ctx.source.query(
      'SELECT action,actor_id FROM review_moderation_audit WHERE review_id=$1 ORDER BY created_at,id',
      [review.id],
    );
    expect(audit.map((r) => r.action)).toEqual([
      'hide',
      'restore',
      'resolve_report',
    ]);
    expect(audit.every((r) => r.actor_id === moderator.id)).toBe(true);
    const history = (
      await ctx
        .auth(
          'get',
          `/admin/reviews/${review.id}/moderation-events?limit=2`,
          moderator,
        )
        .expect(200)
    ).body;
    expect(history.items).toHaveLength(2);
    expect(history.nextCursor).toBeTruthy();
    expect(
      (
        await ctx
          .auth(
            'get',
            `/admin/reviews/${review.id}/moderation-events?limit=2&cursor=${history.nextCursor}`,
            moderator,
          )
          .expect(200)
      ).body.items,
    ).toHaveLength(1);
    expect(
      (
        await ctx
          .auth('get', '/admin/reports?state=resolved', moderator)
          .expect(200)
      ).body.items,
    ).toHaveLength(1);
  });
  it('cannot restore a withdrawn source or keep permissions after the admin role is revoked', async () => {
    await ctx
      .auth('patch', `/admin/reviews/${review.id}/moderation`, moderator)
      .send({ action: 'hide', version: 4, reason: '재검토' })
      .expect(200);
    await ctx.auth('delete', `/media/${photo.id}`).expect(204);
    const [row] = await ctx.source.query(
      'SELECT state,version FROM public_reviews WHERE id=$1',
      [review.id],
    );
    expect(row.state).toBe('withdrawn');
    await ctx
      .auth('patch', `/admin/reviews/${review.id}/moderation`, moderator)
      .send({
        action: 'restore',
        version: row.version,
        reason: '복구 불가 확인',
      })
      .expect(409);
    await ctx.source.query('DELETE FROM community_admins WHERE user_id=$1', [
      moderator.id,
    ]);
    await ctx.auth('get', '/admin/reports', moderator).expect(403);
  });
});
