import { it, expect } from '@jest/globals';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';

it('filters real bundled-station origins through Kakao HTTP, coalesces only within a request and exposes quota failures', async () => {
  const ctx = await createApiContext('kakaotransit', {
    config: { KAKAO_REST_API_KEY: 'synthetic-kakao-key-only' },
  });
  const originalFetch = globalThis.fetch;
  const calls = [];
  let exhausted = false;
  try {
    const user = await ctx.user('kakao-user');
    const ids = Array.from(
      { length: 7 },
      (_, i) => `31000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    );
    // The sixth place is at the station itself, the seventh a short walk away.
    for (const [i, [longitude, latitude]] of [
      [127.01, 37.51],
      [127.01, 37.51],
      [127.02, 37.51],
      [127.03, 37.51],
      [127.04, 37.51],
      [126.963611, 37.508889],
      [126.966, 37.5095],
    ].entries()) {
      await ctx.source.query(
        `INSERT INTO catalog_items(id,kind,title,description,neighborhood,details,source,published) VALUES($1,'place','Fixture','Synthetic','카카오테스트동',$2,'qa-kakao',true)`,
        [ids[i], JSON.stringify({ location: { longitude, latitude } })],
      );
    }
    globalThis.fetch = async (url, init) => {
      expect(url.origin).toBe('https://dapi.kakao.com');
      expect(init.headers.Authorization).toBe(
        'KakaoAK synthetic-kakao-key-only',
      );
      calls.push(url.pathname);
      if (url.pathname.startsWith('/v2/local/search/'))
        return Response.json({ documents: [] });
      expect(url.searchParams.get('start_x')).toBe('126.963611');
      expect(url.searchParams.get('start_y')).toBe('37.508889');
      if (exhausted && url.pathname === '/v2/routing/publictraffic')
        return new Response(
          JSON.stringify({ code: -10, msg: 'fixture quota' }),
          { status: 400 },
        );
      const longitude = Number(url.searchParams.get('end_x'));
      if (url.pathname === '/v2/routing/walk')
        return Response.json(
          longitude === 126.963611
            ? { status: 'SAME_POINT' }
            : {
                status: 'OK',
                route: {
                  properties: { totalTime: longitude === 126.966 ? 300 : 5400 },
                },
              },
        );
      expect(url.pathname).toBe('/v2/routing/publictraffic');
      return Response.json(
        longitude === 126.963611
          ? { status: 'EQUAL_POINTS' }
          : longitude === 127.03 || longitude === 126.966
            ? { status: 'NO_RESULTS' }
            : {
                status: 'OK',
                routes: [
                  {
                    properties: {
                      type: 'BUS_AND_SUBWAY',
                      totalTime:
                        longitude === 127.02
                          ? 1801
                          : longitude === 127.04
                            ? 1799
                            : 1800,
                    },
                    steps: [{ properties: { type: 'WALKING', time: 600 } }],
                  },
                ],
              },
      );
    };
    const call = (path) =>
      request(ctx.http)
        .get('/api/v1' + path)
        .set('Authorization', 'Bearer ' + user.token)
        .expect((res) =>
          assertResponse(ctx.swagger, 'get', '/api/v1' + path, res),
        );
    const plain =
      '/places?neighborhood=' + encodeURIComponent('카카오테스트동');
    const filtered =
      plain +
      '&originStationId=krrail:20c8c8884578bb97a67509a6&maxTravelMinutes=30&limit=20';
    await call(plain).expect(200);
    expect(calls).toHaveLength(0);
    for (let i = 0; i < 2; i++) {
      const result = await call(filtered)
        .expect(200)
        .expect('Cache-Control', 'private, no-store');
      // The place at the station is 0 minutes; the two without a bus or
      // subway route take their walking time, and only the near one fits.
      expect(
        result.body.items.map((item) => [item.id, item.estimatedTravelMinutes]),
      ).toEqual([
        [ids[0], 30],
        [ids[1], 30],
        [ids[4], 30],
        [ids[5], 0],
        [ids[6], 5],
      ]);
      expect(result.body.nextCursor).toBeNull();
      expect(calls).toHaveLength((i + 1) * 8);
    }
    expect(calls.filter((path) => path === '/v2/routing/walk')).toHaveLength(4);
    calls.length = 0;
    const walking =
      plain +
      '&originLatitude=37.508889&originLongitude=126.963611&travelMode=walk&maxTravelMinutes=30&limit=20';
    const onFoot = await call(walking).expect(200);
    expect(
      onFoot.body.items.map((item) => [item.id, item.estimatedTravelMinutes]),
    ).toEqual([
      [ids[5], 0],
      [ids[6], 5],
    ]);
    expect(calls).toEqual(Array(6).fill('/v2/routing/walk'));
    exhausted = true;
    expect((await call(filtered).expect(503)).body.code).toBe(
      'TRANSIT_QUOTA_EXCEEDED',
    );
    const afterQuota = calls.length;
    expect((await call(filtered).expect(503)).body.code).toBe(
      'TRANSIT_QUOTA_EXCEEDED',
    );
    expect(calls).toHaveLength(afterQuota);
    await call(plain).expect(200);
    await call('/transit/stations?query=' + encodeURIComponent('흑석')).expect(
      200,
    );
    expect(calls).toHaveLength(afterQuota);
    // Only transit routing is blocked: origin search and the walking list
    // keep their own budget and still answer.
    await call('/transit/origins?query=' + encodeURIComponent('흑석')).expect(
      200,
    );
    expect((await call(walking).expect(200)).body.items).toHaveLength(2);
    expect(calls.slice(afterQuota).sort()).toEqual([
      '/v2/local/search/address.json',
      '/v2/local/search/keyword.json',
      ...Array(6).fill('/v2/routing/walk'),
    ]);
    expect((await call(filtered).expect(503)).body.code).toBe(
      'TRANSIT_QUOTA_EXCEEDED',
    );
  } finally {
    globalThis.fetch = originalFetch;
    await ctx.close();
  }
});

it('searches non-station origins by keyword and address and validates the HTTP/Swagger contract', async () => {
  const ctx = await createApiContext('kakaoorigins', {
    config: { KAKAO_REST_API_KEY: 'synthetic-local-key' },
  });
  const originalFetch = globalThis.fetch;
  const endpoints = [];
  try {
    const user = await ctx.user('origin-user');
    const search = (query, bearer = user.token) => {
      const call = request(ctx.http)
        .get('/api/v1/transit/origins')
        .query(query);
      if (bearer) call.set('Authorization', 'Bearer ' + bearer);
      return call.expect((res) =>
        assertResponse(ctx.swagger, 'get', '/api/v1/transit/origins', res),
      );
    };
    globalThis.fetch = async (url, init) => {
      expect(url.origin).toBe('https://dapi.kakao.com');
      expect(url.searchParams.get('query')).toBe('춘천');
      expect(init.headers.Authorization).toBe('KakaoAK synthetic-local-key');
      endpoints.push(url.pathname);
      const place = {
        id: '5401',
        place_name: '춘천 예시 광장',
        address_name: '춘천시 예시동 10',
        road_address_name: '춘천시 예시로 30',
        x: '127.7298',
        y: '37.8813',
      };
      const address = {
        address_name: '춘천시 예시동 9',
        address: { address_name: '춘천시 예시동 9' },
        road_address: { address_name: '춘천시 예시길 20' },
        x: '127.7287',
        y: '37.8821',
      };
      const documents =
        url.pathname === '/v2/local/search/address.json' ? [address] : [place];
      return Response.json({
        documents,
        meta: {
          total_count: documents.length,
          pageable_count: documents.length,
          is_end: true,
        },
      });
    };
    await search({ query: '춘천' }, null).expect(401);
    await search({ query: '춘' }).expect(400);
    await search({ query: '춘천', limit: 51 }).expect(400);
    expect(endpoints).toEqual([]);
    const result = await search({ query: ' 춘천 ', limit: 2 })
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(endpoints).toHaveLength(2);
    expect(new Set(endpoints)).toEqual(
      new Set([
        '/v2/local/search/address.json',
        '/v2/local/search/keyword.json',
      ]),
    );
    expect(result.body.items).toHaveLength(2);
    expect(result.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: '춘천 예시 광장',
          latitude: 37.8813,
          longitude: 127.7298,
        }),
        expect.objectContaining({ latitude: 37.8821, longitude: 127.7287 }),
      ]),
    );
    expect(new Set(result.body.items.map((item) => item.id)).size).toBe(2);
    for (const item of result.body.items)
      expect(item.address).toContain('춘천');
  } finally {
    globalThis.fetch = originalFetch;
    await ctx.close();
  }
});
