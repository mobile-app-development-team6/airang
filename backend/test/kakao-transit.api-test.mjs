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
      { length: 5 },
      (_, i) => `31000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    );
    for (const [i, longitude] of [
      127.01, 127.01, 127.02, 127.03, 127.04,
    ].entries()) {
      await ctx.source.query(
        `INSERT INTO catalog_items(id,kind,title,description,neighborhood,details,source,published) VALUES($1,'place','Fixture','Synthetic','카카오테스트동',$2,'qa-kakao',true)`,
        [ids[i], JSON.stringify({ location: { longitude, latitude: 37.51 } })],
      );
    }
    globalThis.fetch = async (url, init) => {
      expect(url.origin + url.pathname).toBe(
        'https://dapi.kakao.com/v2/routing/publictraffic',
      );
      expect(init.headers.Authorization).toBe(
        'KakaoAK synthetic-kakao-key-only',
      );
      expect(url.searchParams.get('start_x')).toBe('126.963611');
      expect(url.searchParams.get('start_y')).toBe('37.508889');
      calls.push(url.href);
      if (exhausted)
        return new Response(
          JSON.stringify({ code: -10, msg: 'fixture quota' }),
          { status: 400 },
        );
      const longitude = Number(url.searchParams.get('end_x'));
      return new Response(
        JSON.stringify(
          longitude === 127.03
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
        ),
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
      expect(result.body.items.map((item) => item.id)).toEqual([
        ids[0],
        ids[1],
        ids[4],
      ]);
      expect(
        result.body.items.every((item) => item.estimatedTravelMinutes === 30),
      ).toBe(true);
      expect(result.body.nextCursor).toBeNull();
      expect(calls).toHaveLength((i + 1) * 4);
    }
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
  } finally {
    globalThis.fetch = originalFetch;
    await ctx.close();
  }
});
