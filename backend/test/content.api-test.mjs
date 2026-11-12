import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApiContext } from './support/api-context.mjs';
import { seedCatalog, catalogSeed } from '../dist/content/catalog-seed.js';
describe('published catalog and replay-safe original development seed', () => {
  let ctx;
  beforeAll(async () => {
    ctx = await createApiContext('content');
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('seeds four original examples exactly once and preserves edits', async () => {
    expect(await seedCatalog(ctx.source)).toBe(4);
    expect(await seedCatalog(ctx.source)).toBe(0);
    await ctx.source.query(
      'UPDATE catalog_items SET description=$1 WHERE id=$2',
      ['Edited by curator', catalogSeed[0].id],
    );
    expect(await seedCatalog(ctx.source)).toBe(0);
    expect(
      (
        await ctx.source.query(
          'SELECT description FROM catalog_items WHERE id=$1',
          [catalogSeed[0].id],
        )
      )[0].description,
    ).toBe('Edited by curator');
  });
  it('paginates without duplication and filters validated age/duration', async () => {
    const first = (
      await request(ctx.http).get('/api/v1/content/plays?limit=2').expect(200)
    ).body;
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBe(first.items[1].id);
    const second = (
      await request(ctx.http)
        .get(`/api/v1/content/plays?limit=2&cursor=${first.nextCursor}`)
        .expect(200)
    ).body;
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map((i) => i.id)).size,
    ).toBe(3);
    const filtered = (
      await request(ctx.http)
        .get('/api/v1/content/plays?ageMonths=24&maxDurationMinutes=5')
        .expect(200)
    ).body;
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0].title).toBe('표정 따라 하기');
    expect(filtered.items[0].developmentOnly).toBe(true);
    expect(
      (
        await request(ctx.http)
          .get('/api/v1/content/plays?ageMonths=100')
          .expect(200)
      ).body.items,
    ).toEqual([]);
  });
  it('returns actual story text and never presents invented places as a real provider feed', async () => {
    const story = (
      await request(ctx.http)
        .get(`/api/v1/content/stories/${catalogSeed[3].id}`)
        .expect(200)
    ).body;
    expect(story.details.sentences).toHaveLength(4);
    expect(story.source).toBe('AIRANG original development seed');
    expect(story).not.toHaveProperty('audioUrl');
    expect(
      (await request(ctx.http).get('/api/v1/content/places').expect(200)).body,
    ).toEqual({ items: [], nextCursor: null });
  });
  it('rejects invalid pagination/filters and hides unpublished or mismatched content', async () => {
    for (const suffix of [
      'limit=101',
      'limit=0',
      'cursor=bad',
      'ageMonths=-1',
      'maxDurationMinutes=241',
      'role=admin',
    ])
      await request(ctx.http)
        .get(`/api/v1/content/plays?${suffix}`)
        .expect(400);
    await request(ctx.http).get('/api/v1/content/unknown').expect(400);
    await request(ctx.http)
      .get(`/api/v1/content/stories/${catalogSeed[0].id}`)
      .expect(404);
    await request(ctx.http)
      .get(`/api/v1/content/plays/${randomUUID()}`)
      .expect(404);
    await ctx.source.query(
      'UPDATE catalog_items SET published=false WHERE id=$1',
      [catalogSeed[0].id],
    );
    await request(ctx.http)
      .get(`/api/v1/content/plays/${catalogSeed[0].id}`)
      .expect(404);
    expect(
      (await request(ctx.http).get('/api/v1/content/plays').expect(200)).body
        .items,
    ).toHaveLength(2);
  });
});
