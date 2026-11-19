import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApiContext } from './support/api-context.mjs';
import { PlaceResearch1794481900000 } from '../dist/database/migrations/1794481900000-place-research.js';
import {
  importPlaceResearch,
  readPlaceDataset,
  placeResearchId,
} from '../dist/content/place-research.js';

describe('real place research import and publication boundaries', () => {
  let ctx, owner;
  const dataset = readPlaceDataset();
  const id = (researchId) => placeResearchId(dataset.datasetKey, researchId);
  beforeAll(async () => {
    ctx = await createApiContext('place_research');
    owner = await ctx.user('research-owner');
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('imports every research row once and preserves source history and nulls', async () => {
    expect(await importPlaceResearch(ctx.source, dataset)).toEqual({
      applied: true,
      places: 53,
      published: 52,
    });
    const replay = await Promise.all([
      importPlaceResearch(ctx.source, dataset),
      importPlaceResearch(ctx.source, dataset),
    ]);
    expect(replay.every((result) => result.applied === false)).toBe(true);
    const [counts] = await ctx.source.query(`SELECT
      (SELECT count(*)::int FROM place_research_records) AS records,
      (SELECT count(*)::int FROM place_research_imports) AS imports,
      (SELECT jsonb_array_length(payload->'exclusions') FROM place_research_imports LIMIT 1) AS exclusions,
      (SELECT count(*)::int FROM catalog_items WHERE min_age_months IS NULL AND max_age_months IS NULL AND duration_minutes IS NULL) AS unknowns`);
    expect(counts).toEqual({
      records: 53,
      imports: 1,
      exclusions: 15,
      unknowns: 53,
    });
    // Replaying an identical source snapshot does not undo subsequent curation.
    await ctx.source.query(
      'UPDATE catalog_items SET description=$1 WHERE id=$2',
      ['Curator edit', id('P001')],
    );
    await importPlaceResearch(ctx.source, dataset);
    expect(
      (
        await ctx.source.query(
          'SELECT description FROM catalog_items WHERE id=$1',
          [id('P001')],
        )
      )[0].description,
    ).toBe('Curator edit');
  });

  it('publishes curated information only and hides the unresolved address on every catalog route', async () => {
    const response = await request(ctx.http)
      .get('/api/v1/content/places?limit=100')
      .expect(200);
    expect(response.body.items).toHaveLength(52);
    expect(response.body.nextCursor).toBeNull();
    expect(
      response.body.items.filter((item) => item.details.location),
    ).toHaveLength(22);
    expect(
      response.body.items.every((item) => item.developmentOnly === false),
    ).toBe(true);
    for (const prefix of ['/content/places', '/places']) {
      await request(ctx.http)
        .get(`/api/v1${prefix}/${id('G002')}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .expect(404);
    }
    const page = await request(ctx.http)
      .get(`/api/v1/content/places/${id('DJ260201')}`)
      .expect(200);
    expect(page.body.minAgeMonths).toBeNull();
    expect(page.body.durationMinutes).toBeNull();
    expect(page.body.details.location).toBeNull();
    expect(page.body.details.scheduledClosures[0]).toMatchObject({
      start: '2026-11-28',
      end: '2026-11-29',
    });
    const serialized = JSON.stringify(response.body);
    for (const privateField of [
      'prior_record_json',
      'field_verification_json',
      'phone_or_site_questions',
      'jsessionid',
      'content_sha256',
    ])
      expect(serialized).not.toContain(privateField);
    expect(
      response.body.items.some(
        (item) =>
          item.details.location?.attribution === '© OpenStreetMap contributors',
      ),
    ).toBe(true);
  });

  it('does not turn conditional birth-year admission or unknown duration into an automatic recommendation', async () => {
    for (const query of ['ageMonths=48', 'maxDurationMinutes=240']) {
      expect(
        (
          await request(ctx.http)
            .get(`/api/v1/content/places?${query}`)
            .expect(200)
        ).body.items,
      ).toEqual([]);
    }
    const auth = (method, path) =>
      request(ctx.http)
        [method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${owner.token}`);
    const family = (
      await auth('post', '/families')
        .send({ name: 'Research check', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    const child = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Child',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    const rec = (
      await auth(
        'get',
        `/families/${family.id}/place-recommendations?childId=${child.id}`,
      ).expect(200)
    ).body;
    expect(rec).toMatchObject({
      items: [],
      catalogAvailable: true,
      recommendationReviewRequired: true,
      emptyReason: 'PLACE_RECOMMENDATION_REVIEW_REQUIRED',
      liveProviderConnected: false,
    });
    // Even an accidental numeric-age edit cannot override the explicit recommendation hold.
    await ctx.source.query(
      'UPDATE catalog_items SET min_age_months=0,max_age_months=216,duration_minutes=10 WHERE id=$1',
      [id('P001')],
    );
    expect(
      (
        await request(ctx.http)
          .get('/api/v1/content/places?ageMonths=48')
          .expect(200)
      ).body.items,
    ).toEqual([]);
  });

  it('updates stable IDs on a new snapshot and rolls back a conflicting import completely', async () => {
    const changed = structuredClone(dataset);
    changed.places[0].intro_short = 'Updated verified description';
    changed.places[0].list_publication_status = '보류(재확인)';
    expect((await importPlaceResearch(ctx.source, changed)).published).toBe(51);
    expect(
      (
        await ctx.source.query(
          'SELECT id,description,published FROM catalog_items WHERE id=$1',
          [id('P001')],
        )
      )[0],
    ).toEqual({
      id: id('P001'),
      description: 'Updated verified description',
      published: false,
    });
    expect(
      (
        await ctx.source.query(
          'SELECT count(*)::int AS count FROM place_research_records',
        )
      )[0].count,
    ).toBe(53);
    const conflict = structuredClone(changed);
    conflict.places[1].intro_short = 'Conflict must not partially apply';
    await ctx.source.query(
      "UPDATE catalog_items SET source='unrelated curated data' WHERE id=$1",
      [id('P002')],
    );
    await expect(importPlaceResearch(ctx.source, conflict)).rejects.toThrow(
      'overwrite unrelated',
    );
    expect(
      (
        await ctx.source.query(
          'SELECT count(*)::int AS count FROM place_research_imports',
        )
      )[0].count,
    ).toBe(2);
  });

  it('keeps known age/time requirements for plays and refuses destructive research rollback', async () => {
    await expect(
      ctx.source.query(
        `INSERT INTO catalog_items(id,kind,title,description,min_age_months,max_age_months,duration_minutes,details,source) VALUES($1,'play','Missing ages','Must fail',NULL,NULL,NULL,'{}','test')`,
        [randomUUID()],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const runner = ctx.source.createQueryRunner();
    try {
      await expect(
        new PlaceResearch1794481900000().down(runner),
      ).rejects.toThrow('Export/resolve place research');
    } finally {
      await runner.release();
    }
    expect(
      (
        await ctx.source.query(
          'SELECT count(*)::int AS count FROM place_research_records',
        )
      )[0].count,
    ).toBe(53);
  });
});
