import { beforeAll, afterAll, it, expect } from '@jest/globals';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { importPlaceResearch } from '../dist/content/place-research.js';
let c, u;
const get = (p) =>
  request(c.http)
    .get('/api/v1' + p)
    .set('Authorization', 'Bearer ' + u.token);
beforeAll(async () => {
  c = await createApiContext('areas');
  u = await c.user('areas');
  await importPlaceResearch(c.source);
});
afterAll(async () => {
  await c?.close();
});
it('lists only real published region choices and keeps unknown neighborhood places in district-wide results', async () => {
  const result = (await get('/places/areas').expect(200)).body;
  expect(
    result.items.reduce((n, a) => n + a.placeCount, 0) +
      result.unassignedDistrictCount,
  ).toBe(52);
  const dongjak = result.items.find((a) => a.district === '동작구');
  expect(dongjak.placeCount).toBe(52);
  expect(
    dongjak.neighborhoods.reduce((n, a) => n + a.placeCount, 0) +
      dongjak.unassignedNeighborhoodCount,
  ).toBe(52);
  expect(
    (await get('/places?limit=100&district=' + encodeURIComponent('동작구')))
      .body.items,
  ).toHaveLength(52);
  for (const area of dongjak.neighborhoods) {
    const response = await get(
      '/places?limit=100&district=' +
        encodeURIComponent('동작구') +
        '&neighborhood=' +
        encodeURIComponent(area.name),
    ).expect(200);
    expect(response.body.items).toHaveLength(area.placeCount);
    expect(response.body.items.every((p) => p.neighborhood === area.name)).toBe(
      true,
    );
  }
});
it('returns empty pages for unmatched districts, preserves UUID pagination and rejects unsupported transit filters', async () => {
  expect(
    (await get('/places?district=' + encodeURIComponent('없는구'))).body.items,
  ).toEqual([]);
  const p = (
    await get('/places?limit=1&district=' + encodeURIComponent('동작구'))
  ).body;
  expect(p.nextCursor).not.toBeNull();
  const next = (
    await get(
      '/places?limit=1&district=' +
        encodeURIComponent('동작구') +
        '&cursor=' +
        p.nextCursor,
    )
  ).body;
  expect(next.items[0].id).not.toBe(p.items[0].id);
  await get('/places?district=').expect(400);
  await get('/places?travelMinutes=30').expect(400);
  await get('/places?stroller=true').expect(400);
  await request(c.http).get('/api/v1/places/areas').expect(401);
});
