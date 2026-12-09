import { beforeAll, afterAll, describe, it, expect, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';

const station = {
  id: 'krrail:000000000000000000000101',
  name: '중앙',
  line: '1호선',
  longitude: 126.9,
  latitude: 37.5,
};
const interchange = {
  ...station,
  id: 'krrail:000000000000000000000201',
  line: '4호선',
  longitude: 127.1,
};
const id = (n) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const durations = new Map([
  [1, 1801],
  [4, null],
  [6, 1800],
  [7, 1799],
  [8, 3600],
  [9, 3601],
  [10, 5400],
  [11, 5401],
  [12, 1],
  [106, 1200],
  [107, 1799],
  [108, 1700],
  [109, 1799],
  [110, 1800],
  [111, 1500],
  [112, 100],
]);
const points = new Map(
  [...durations.keys()].map((n) => [127 + n / 10000, durations.get(n)]),
);
let c,
  user,
  outsider,
  family,
  child,
  active = 0,
  peak = 0,
  calls = [],
  fail = false,
  hang = false,
  delay = 0;
const provider = {
  ensureRouting() {},
  async search(_query, limit) {
    return [station, interchange].slice(0, limit);
  },
  async station(value) {
    return value === station.id
      ? station
      : value === interchange.id
        ? interchange
        : null;
  },
  async shortestSeconds(origin, destination, signal, mode) {
    calls.push({ origin, destination, mode });
    active++;
    peak = Math.max(peak, active);
    try {
      if (fail)
        throw new ServiceUnavailableException({
          code: 'TRANSIT_UNAVAILABLE',
          message: 'test-only provider failure',
        });
      if (hang)
        await new Promise((_resolve, reject) => {
          const abort = () =>
            reject(
              new ServiceUnavailableException({
                code: 'TRANSIT_UNAVAILABLE',
                message: 'cancelled',
              }),
            );
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort, { once: true });
        });
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      return origin.longitude === interchange.longitude
        ? 1
        : (points.get(destination.longitude) ?? null);
    } finally {
      active--;
    }
  },
};
const get = (path, u = user) =>
  request(c.http)
    .get('/api/v1' + path)
    .set('Authorization', 'Bearer ' + u.token)
    .expect((res) => assertResponse(c.swagger, 'get', '/api/v1' + path, res));
const filters =
  '&originStationId=krrail:000000000000000000000101&maxTravelMinutes=30&maxDurationMinutes=30';
const plain = '/places?ageMonths=48';
const rec = () =>
  `/families/${family.id}/place-recommendations?childId=${child.id}`;

describe('station-coordinate transit filters before response pagination', () => {
  beforeAll(async () => {
    // These cases load the filtered list far faster than a person does.
    c = await createApiContext('transitplaces', {
      transitProvider: provider,
      config: {
        TRANSIT_SEARCH_TIMEOUT_MS: 5000,
        TRANSIT_USER_SEARCHES_PER_MINUTE: 600,
      },
    });
    user = await c.user('transit-user');
    outsider = await c.user('outsider');
    family = (
      await request(c.http)
        .post('/api/v1/families')
        .set('Authorization', 'Bearer ' + user.token)
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    child = (
      await request(c.http)
        .post(`/api/v1/families/${family.id}/children`)
        .set('Authorization', 'Bearer ' + user.token)
        .send({
          nickname: 'Child',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    for (let n = 1; n <= 112; n++) {
      const point = durations.has(n)
        ? {
            longitude: 127 + n / 10000,
            latitude: 37.5,
            coordinateSystem: 'WGS84',
            pointType: 'Synthetic point',
            provider: 'Test fixture',
            sourceUrl: 'https://example.test/point',
            checkedOn: '2026-11-22',
            license: 'Test only',
            licenseUrl: 'https://example.test/license',
            attribution: 'Synthetic coordinates',
            entranceVerified: false,
          }
        : null;
      const location =
        n === 3
          ? { longitude: 127, latitude: 500 }
          : n === 5
            ? { longitude: 127, latitude: 37.5, coordinateSystem: 'EPSG:5179' }
            : point;
      await c.source.query(
        `INSERT INTO catalog_items(id,kind,title,description,min_age_months,max_age_months,duration_minutes,neighborhood,details,source,published) VALUES($1,'place',$2,'Synthetic transit fixture',$3,$4,$5,'테스트동',$6,'qa-transit',$7)`,
        [
          id(n),
          `Fixture ${n}`,
          n === 110 ? null : n === 109 ? 100 : 0,
          n === 110 ? null : n === 109 ? 120 : 216,
          n === 108 ? 90 : 20,
          JSON.stringify({
            location,
            address: '서울특별시 동작구 예시로',
            recommendation: {
              automaticEligible: n !== 111,
              reason: 'QA_FIXTURE',
              ageAssessment: null,
              timeAssessment: null,
              limitations: null,
            },
          }),
          n !== 112,
        ],
      );
    }
  });
  afterAll(async () => {
    await c?.close();
  });

  it('searches and restores exact same-named stations with different line IDs and enforces validation/auth', async () => {
    const result = await get(
      '/transit/stations?query=' + encodeURIComponent('중앙'),
    ).expect(200);
    expect(result.body).toEqual({ items: [station, interchange] });
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(
      (
        await get('/transit/stations/krrail:000000000000000000000201').expect(
          200,
        )
      ).body,
    ).toEqual(interchange);
    await get('/transit/stations/krrail:000000000000000000000999').expect(404);
    await get('/transit/stations/central').expect(400);
    await get('/transit/stations?query=x').expect(400);
    await get('/transit/stations?query=central&limit=51').expect(400);
    await request(c.http)
      .get('/api/v1/transit/stations?query=central')
      .expect(401);
    const limit = c.swagger.paths[
      '/api/v1/transit/stations'
    ].get.parameters.find((p) => p.name === 'limit');
    expect(limit.schema.maximum).toBe(50);
  });
  it('includes 1800 seconds, excludes 1801, skips missing/invalid coordinates and no-path places', async () => {
    calls = [];
    const result = (await get(plain + filters + '&limit=100').expect(200)).body;
    expect(result.items.map((p) => p.id)).toEqual([6, 7, 12, 106, 107].map(id));
    expect(result.nextCursor).toBeNull();
    expect(
      result.items.find((p) => p.id === id(6)).estimatedTravelMinutes,
    ).toBe(30);
    expect(
      result.items.find((p) => p.id === id(7)).estimatedTravelMinutes,
    ).toBe(30);
    expect(
      result.items.find((p) => p.id === id(12)).estimatedTravelMinutes,
    ).toBe(1);
    expect(
      calls.every(
        (call) =>
          call.origin.longitude === station.longitude &&
          call.origin.latitude === station.latitude,
      ),
    ).toBe(true);
    expect(
      calls.some((call) => call.destination.longitude === 127 + 4 / 10000),
    ).toBe(true);
    expect(
      calls.some((call) => call.destination.longitude === 127 + 108 / 10000),
    ).toBe(false);
    expect(
      calls.some((call) => call.destination.longitude === 127 + 112 / 10000),
    ).toBe(false);
  });
  it('applies 60 and 90 minute boundaries without changing the venue stay-duration filter', async () => {
    for (const [minutes, include, exclude] of [
      [60, 8, 9],
      [90, 10, 11],
    ]) {
      const result = (
        await get(
          `${plain}&originStationId=krrail:000000000000000000000101&maxTravelMinutes=${minutes}&limit=100`,
        ).expect(200)
      ).body;
      expect(
        result.items.find((p) => p.id === id(include)).estimatedTravelMinutes,
      ).toBe(minutes);
      expect(result.items.some((p) => p.id === id(exclude))).toBe(false);
    }
    calls = [];
    expect(
      (await get(plain + filters + '&maxDurationMinutes=10').expect(400)).body
        .code,
    ).toBeDefined();
    const empty = (
      await get(
        `${plain}&originStationId=krrail:000000000000000000000101&maxTravelMinutes=30&maxDurationMinutes=10`,
      ).expect(200)
    ).body;
    expect(empty).toEqual({ items: [], nextCursor: null });
    expect(calls).toHaveLength(0);
  });
  it('fills pages after filtering and scans beyond the first 100 catalog entries without skips or duplicates', async () => {
    const seen = [];
    let cursor;
    do {
      const result = (
        await get(
          `${plain}${filters}&limit=2${cursor ? '&cursor=' + cursor : ''}`,
        ).expect(200)
      ).body;
      if (result.nextCursor) expect(result.items).toHaveLength(2);
      seen.push(...result.items.map((p) => p.id));
      cursor = result.nextCursor;
    } while (cursor);
    expect(seen).toEqual([6, 7, 12, 106, 107].map(id));
    expect(new Set(seen).size).toBe(seen.length);
  });
  it('uses the same transit filter for family recommendations after checking family/child access and server age', async () => {
    expect(
      (await get(rec() + filters + '&limit=100').expect(200)).body.items.map(
        (p) => p.id,
      ),
    ).toEqual([6, 7, 12, 106, 107].map(id));
    calls = [];
    await get(rec() + filters, outsider).expect(404);
    await get(
      `/families/${family.id}/place-recommendations?childId=${randomUUID()}${filters}`,
    ).expect(404);
    await get(rec() + filters + '&ageMonths=48').expect(400);
    expect(calls).toHaveLength(0);
  });
  it('resolves legacy station coordinates from their own station IDs', async () => {
    const result = (
      await get(
        plain +
          filters.replace(
            'krrail:000000000000000000000101',
            'krrail:000000000000000000000201',
          ) +
          '&limit=100',
      ).expect(200)
    ).body;
    expect(result.items.some((p) => p.id === id(1))).toBe(true);
    expect(result.items.every((p) => p.estimatedTravelMinutes === 1)).toBe(
      true,
    );
    await get(plain + filters + '&originLongitude=127').expect(400);
  });
  it('requires paired parameters, allowed minute values and a real resolvable station', async () => {
    for (const query of [
      'originStationId=krrail:000000000000000000000101',
      'maxTravelMinutes=30',
      'originStationId=krrail:000000000000000000000101&maxTravelMinutes=31',
      'originStationId=krrail:000000000000000000000101&maxTravelMinutes=30.1',
      'originStationId=강남&maxTravelMinutes=30',
      'originStationId=krrail:000000000000000000000101&maxTravelMinutes=',
      'originStationId=krrail:000000000000000000000101&maxTravelMinutes=30&maxTravelMinutes=60',
    ])
      await get('/places?' + encodeURI(query)).expect(400);
    await get(
      plain +
        filters.replace(
          'krrail:000000000000000000000101',
          'krrail:000000000000000000000999',
        ),
    ).expect(404);
  });
  it('routes arbitrary WGS84 origins by the selected mode for both catalogs', async () => {
    for (const mode of ['transit', 'walk', 'car']) {
      const coordinates =
        '&originLatitude=37.8813&originLongitude=127.7298&maxTravelMinutes=30&travelMode=' +
        mode;
      for (const path of [plain, rec()]) {
        calls = [];
        const first = (await get(path + coordinates + '&limit=1').expect(200))
          .body;
        expect(first.items[0].id).toBe(id(6));
        expect(first.items[0].estimatedTravelMinutes).toBe(30);
        expect(first.nextCursor).toBe(id(6));
        const second = (
          await get(
            path + coordinates + '&limit=1&cursor=' + first.nextCursor,
          ).expect(200)
        ).body;
        expect(second.items[0].id).toBe(id(7));
        expect(calls.length).toBeGreaterThan(0);
        expect(
          calls.every(
            (call) =>
              call.mode === mode &&
              call.origin.longitude === 127.7298 &&
              call.origin.latitude === 37.8813,
          ),
        ).toBe(true);
      }
    }
    calls = [];
    await get(
      rec() +
        '&originLatitude=37.8813&originLongitude=127.7298&maxTravelMinutes=30&travelMode=walk',
      outsider,
    ).expect(404);
    expect(calls).toHaveLength(0);
  });
  it('rejects partial, mixed, malformed or unsupported route conditions before calling the provider', async () => {
    calls = [];
    const base = 'originLatitude=37.88&originLongitude=127.72';
    const time = 'maxTravelMinutes=30';
    for (const query of [
      base,
      base + '&' + time,
      base + '&travelMode=car',
      base + '&travelMode=fly&' + time,
      base + '&travelMode=walk&maxTravelMinutes=31',
      'originLatitude=37.88&travelMode=car&' + time,
      'originLongitude=127.72&travelMode=car&' + time,
      'travelMode=walk&' + time,
      base + '&travelMode=walk&' + time + '&originStationId=' + station.id,
      'originStationId=' + station.id + '&travelMode=car&' + time,
      'originLatitude=&originLongitude=127&travelMode=walk&' + time,
      'originLatitude=91&originLongitude=127&travelMode=walk&' + time,
      'originLatitude=37&originLongitude=181&travelMode=walk&' + time,
      base + '&originLatitude=0&travelMode=walk&' + time,
    ]) {
      await get('/places?' + query).expect(400);
      await get(rec() + '&' + query).expect(400);
    }
    expect(calls).toHaveLength(0);
  });
  it('keeps legacy queries working and marks the unavailable estimate null without calling the route provider', async () => {
    calls = [];
    const result = (await get('/places?limit=2').expect(200)).body;
    expect(result.items.map((p) => p.id)).toEqual([id(1), id(2)]);
    expect(result.items.every((p) => p.estimatedTravelMinutes === null)).toBe(
      true,
    );
    expect(result.nextCursor).toBe(id(2));
    expect(calls).toHaveLength(0);
  });
  it('reports provider failure instead of a partial/empty successful page and bounds concurrent calls across requests', async () => {
    fail = true;
    try {
      expect((await get(plain + filters).expect(503)).body.code).toBe(
        'TRANSIT_UNAVAILABLE',
      );
    } finally {
      fail = false;
    }
    peak = 0;
    delay = 5;
    try {
      await Promise.all([
        get(plain + filters + '&limit=100').expect(200),
        get(plain + filters + '&limit=100').expect(200),
      ]);
    } finally {
      delay = 0;
    }
    expect(peak).toBeLessThanOrEqual(4);
    expect(active).toBe(0);
  });
});

it('searches and restores bundled stations without a Kakao key; only routing is unavailable', async () => {
  const ctx = await createApiContext('transitmissing', {
    config: { KAKAO_REST_API_KEY: '' },
  });
  try {
    const u = await ctx.user('missing');
    const call = (path) =>
      request(ctx.http)
        .get('/api/v1' + path)
        .set('Authorization', 'Bearer ' + u.token);
    await call('/places').expect(200);
    expect(
      (
        await call(
          '/places?originStationId=krrail:000000000000000000000101&maxTravelMinutes=30',
        ).expect(503)
      ).body.code,
    ).toBe('TRANSIT_NOT_CONFIGURED');
    const response = await call(
      '/transit/stations?query=' + encodeURIComponent('흑석역'),
    ).expect(200);
    assertResponse(ctx.swagger, 'get', '/api/v1/transit/stations', response);
    expect(response.body.items).toHaveLength(1);
    const selected = response.body.items[0];
    expect(selected).toMatchObject({
      id: 'krrail:20c8c8884578bb97a67509a6',
      name: '흑석(중앙대입구)',
      line: '서울 도시철도 9호선',
      longitude: 126.963611,
      latitude: 37.508889,
    });
    expect(
      (await call('/transit/stations/' + selected.id).expect(200)).body,
    ).toEqual(selected);
    expect(
      (
        await call('/transit/stations?query=nonexistent-station-xyz').expect(
          200,
        )
      ).body.items,
    ).toEqual([]);
    await call('/transit/stations/odsay:222').expect(400);
    await call('/transit/stations/krrail:' + '0'.repeat(24)).expect(404);
  } finally {
    await ctx.close();
  }
});
it('cancels a filtered search on its overall deadline and releases provider slots for later searches', async () => {
  const ctx = await createApiContext('transitdeadline', {
    transitProvider: provider,
    config: { TRANSIT_SEARCH_TIMEOUT_MS: 100 },
  });
  try {
    const u = await ctx.user('deadline');
    await ctx.source.query(
      `INSERT INTO catalog_items(id,kind,title,description,details,source,published) VALUES($1,'place','Deadline','Fixture',$2,'qa-transit',true)`,
      [
        id(1),
        JSON.stringify({ location: { longitude: 127.0001, latitude: 37.5 } }),
      ],
    );
    const call = () =>
      request(ctx.http)
        .get(
          '/api/v1/places?originStationId=krrail:000000000000000000000101&maxTravelMinutes=30',
        )
        .set('Authorization', 'Bearer ' + u.token);
    const warned = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    hang = true;
    try {
      expect((await call().expect(503)).body.code).toBe('TRANSIT_UNAVAILABLE');
      // The trace names the mode and nothing about where the search started.
      expect(warned.mock.calls).toEqual([
        ['Travel search passed its deadline | mode=transit'],
      ]);
    } finally {
      hang = false;
      warned.mockRestore();
    }
    expect(active).toBe(0);
    await call().expect(200);
  } finally {
    hang = false;
    await ctx.close();
  }
});
it('limits travel-filtered list loads per signed-in user across both list routes, and never the plain lists', async () => {
  const ctx = await createApiContext('transitlimit', {
    transitProvider: provider,
    config: { TRANSIT_USER_SEARCHES_PER_MINUTE: 3 },
  });
  try {
    const first = await ctx.user('limit-first');
    const second = await ctx.user('limit-second');
    const post = (path, body) =>
      request(ctx.http)
        .post('/api/v1' + path)
        .set('Authorization', 'Bearer ' + first.token)
        .send({ ...body, idempotencyKey: randomUUID() })
        .expect(201);
    const home = (await post('/families', { name: 'Family' })).body;
    const kid = (
      await post(`/families/${home.id}/children`, {
        nickname: 'Child',
        birthDate: '2022-03-04',
      })
    ).body;
    await ctx.source.query(
      `INSERT INTO catalog_items(id,kind,title,description,details,source,published) VALUES($1,'place','Limit','Fixture',$2,'qa-transit',true)`,
      [
        id(6),
        JSON.stringify({ location: { longitude: 127.0006, latitude: 37.5 } }),
      ],
    );
    const call = (path, u = first) =>
      request(ctx.http)
        .get('/api/v1' + path)
        .set('Authorization', 'Bearer ' + u.token)
        .expect((res) =>
          assertResponse(ctx.swagger, 'get', '/api/v1' + path, res),
        );
    const filtered =
      '/places?originStationId=krrail:000000000000000000000101&maxTravelMinutes=30';
    const recommended = `/families/${home.id}/place-recommendations?childId=${kid.id}&originLatitude=37.5&originLongitude=127&travelMode=walk&maxTravelMinutes=30`;
    calls = [];
    expect((await call(filtered).expect(200)).body.items).toHaveLength(1);
    await call(recommended).expect(200);
    await call(filtered).expect(200);
    const asked = calls.length;
    expect(asked).toBeGreaterThan(0);
    for (const path of [filtered, recommended]) {
      const refused = await call(path).expect(429);
      expect(refused.body).toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
      });
      const wait = Number(refused.headers['retry-after']);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60);
    }
    expect(calls).toHaveLength(asked);
    // Counted by account, not by address: another user on the same
    // connection is served, and so are lists that ask no route.
    await call(filtered, second).expect(200);
    await call('/places').expect(200);
    await call(
      `/families/${home.id}/place-recommendations?childId=${kid.id}`,
    ).expect(200);
    await call('/places/areas').expect(200);
    expect(calls).toHaveLength(asked + 1);
  } finally {
    await ctx.close();
  }
});
