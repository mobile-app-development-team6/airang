import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { access, mkdir, rename, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { communityContext } from './support/community-context.mjs';
import { MediaService } from '../dist/media/media.service.js';
describe('public media erasure survives failures, source withdrawal and account cascades', () => {
  let ctx, photo, review, key, imageUrl;
  beforeAll(async () => {
    ctx = await communityContext('publiccleanup');
    photo = await ctx.upload();
    review = await ctx.publish({ photos: [photo.id] });
    const [image] = await ctx.source.query(
      'SELECT storage_key,id FROM public_review_images WHERE review_id=$1',
      [review.id],
    );
    key = image.storage_key;
    imageUrl = `/api/v1/public/review-images/${image.id}`;
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('withdraws immediately but records physical unlink failure until the same delete is retried', async () => {
    const path = join(ctx.mediaRoot, key);
    const saved = path + '.saved';
    await rename(path, saved);
    await mkdir(path);
    try {
      // The review is gone for everyone at once, so the delete succeeds even
      // though the file could not be removed yet.
      await ctx.auth('delete', `/reviews/${review.id}?version=2`).expect(204);
      await request(ctx.http).get(imageUrl).expect(404);
      const [pending] = await ctx.source.query(
        'SELECT state,error_code FROM public_media_deletions WHERE storage_key=$1',
        [key],
      );
      expect(pending).toEqual({
        state: 'pending',
        error_code: 'FILE_DELETE_FAILED',
      });
    } finally {
      await rmdir(path);
      await rename(saved, path);
    }
    await ctx.auth('delete', `/reviews/${review.id}?version=2`).expect(204);
    await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
    await ctx.auth('get', `/media/${photo.id}/content`).expect(200);
    const [done] = await ctx.source.query(
      'SELECT state,attempts FROM public_media_deletions WHERE storage_key=$1',
      [key],
    );
    expect(done.state).toBe('deleted');
    expect(done.attempts).toBe(2);
  });
  it('queues the public copy on source withdrawal and unlinks it through the trusted worker', async () => {
    const next = await ctx.publish({ photos: [photo.id] });
    const [image] = await ctx.source.query(
      'SELECT storage_key,id FROM public_review_images WHERE review_id=$1',
      [next.id],
    );
    await ctx
      .auth(
        'delete',
        `/families/${ctx.family.id}/activities/${next.activity.id}?version=1`,
      )
      .expect(204);
    await request(ctx.http)
      .get(`/api/v1/public/review-images/${image.id}`)
      .expect(404);
    const result = await ctx.app.get(MediaService).cleanupPublicCopies();
    expect(result.remaining).toBe(0);
    await expect(
      access(join(ctx.mediaRoot, image.storage_key)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await ctx.auth('get', `/media/${photo.id}/content`).expect(200);
  });
  it('bounds active family reviews without creating unpublished snapshots on quota failure', async () => {
    await ctx.source.query(
      "INSERT INTO public_reviews(family_id,author_id,creation_key,creation_hash,age_band) SELECT $1,$2,gen_random_uuid(),repeat('0',64),'3-5' FROM generate_series(1,100)",
      [ctx.family.id, ctx.owner.id],
    );
    const response = await ctx
      .auth('post', `/families/${ctx.family.id}/review-drafts`)
      .send({
        activityId: review.activity.id,
        title: '공원 후기',
        body: '편하게 쉬었어요.',
        neighborhood: '서교동',
        idempotencyKey: randomUUID(),
      })
      .expect(409);
    expect(response.body.code).toBe('PUBLIC_REVIEW_QUOTA');
    await ctx.source.query(
      'DELETE FROM public_reviews WHERE source_activity_id IS NULL',
    );
  });
  it('removes a deleted reporter details without removing the published review', async () => {
    const next = await ctx.publish();
    const report = (
      await ctx
        .auth('post', `/reviews/${next.id}/reports`, ctx.reader)
        .send({ reason: 'privacy', details: '신고자의 비공개 상세' })
        .expect(201)
    ).body;
    const removed = (
      await ctx
        .auth('delete', '/users/me', ctx.reader)
        .send({ password: 'test-password-only-123', confirm: true })
        .expect(202)
    ).body;
    expect(removed.state).toBe('completed');
    const [row] = await ctx.source.query(
      'SELECT details,reporter_id,resolution_note FROM review_reports WHERE id=$1',
      [report.id],
    );
    expect(row).toEqual({
      details: '',
      reporter_id: null,
      resolution_note: null,
    });
    await request(ctx.http)
      .get(`/api/v1/public/reviews/${next.id}`)
      .expect(200);
  });
  it('completes account deletion only after every original and public copy is physically removed', async () => {
    const keeper = await ctx.user('keeper');
    const next = await ctx.publish({ photos: [photo.id] });
    const keys = (
      await ctx.source.query(
        'SELECT storage_key FROM media UNION ALL SELECT storage_key FROM public_review_images WHERE storage_key IS NOT NULL',
      )
    ).map((r) => r.storage_key);
    const response = (
      await ctx
        .auth('delete', '/users/me')
        .send({ password: 'test-password-only-123', confirm: true })
        .expect(202)
    ).body;
    expect(response.state).toBe('completed');
    for (const file of keys)
      await expect(access(join(ctx.mediaRoot, file))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    expect(
      await ctx.source.query('SELECT id FROM families WHERE id=$1', [
        ctx.family.id,
      ]),
    ).toHaveLength(0);
    expect(
      await ctx.source.query(
        "SELECT id FROM public_media_deletions WHERE state='pending'",
      ),
    ).toHaveLength(0);
    const [task] = await ctx.source.query(
      'SELECT public_keys FROM account_deletions WHERE id=$1',
      [response.id],
    );
    expect(task.public_keys).toEqual([]);
    await request(ctx.http)
      .get(`/api/v1/public/reviews/${next.id}`)
      .expect(404);
    await ctx.auth('get', '/users/me', keeper).expect(200);
  });
});
