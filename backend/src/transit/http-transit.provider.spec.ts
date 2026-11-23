import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StationCatalog } from './station-catalog.js';
import { HttpTransitProvider } from './http-transit.provider.js';
import { validateEnvironment } from '../config/env.validation.js';
const origin = { longitude: 126.97, latitude: 37.5 };
const destination = { longitude: 126.98, latitude: 37.51 };
const settings = { KAKAO_REST_API_KEY: 'route-test-only' };
const provider = (env = {}) =>
  new HttpTransitProvider(
    new ConfigService(validateEnvironment({ ...settings, ...env })),
    new StationCatalog(),
  );
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const route = (totalTime: number, type = 'BUS', walkTime = 120) => ({
  properties: { type, totalTime },
  steps: [{ properties: { type: 'WALKING', time: walkTime } }],
});
const paths = (...routes: unknown[]) => ({ status: 'OK', routes });
const walked = (totalTime: number) => ({
  status: 'OK',
  route: { properties: { totalTime } },
});
const signal = () => new AbortController().signal;
/** Answers each Kakao product by the last segment of its path. */
function kakao(products: Record<string, () => Response>) {
  const fetcher = vi.fn(async (url: URL) => {
    const answer = products[url.pathname.split('/').at(-1)!];
    if (!answer) throw new Error(`unexpected call to ${url.pathname}`);
    return answer();
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
let warned: MockInstance<Logger['warn']>;
beforeEach(() => {
  warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('Bundled station selection and Kakao Map transit contract', () => {
  it('uses server REST authentication and exact WGS84 coordinates without leaking keys into URLs', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        json(
          paths(
            route(1801, 'SUBWAY', 401),
            route(1800, 'BUS_AND_SUBWAY', 900),
            route(1900),
            route(20, 'AIRPLANE'),
          ),
        ),
      );
    vi.stubGlobal('fetch', fetcher);
    expect(
      await provider().shortestSeconds(origin, destination, signal()),
    ).toBe(1800);
    const [url, init] = fetcher.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://dapi.kakao.com/v2/routing/publictraffic',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start_x: '126.97',
      start_y: '37.5',
      end_x: '126.98',
      end_y: '37.51',
      input_coord: 'WGS84',
      output_coord: 'WGS84',
    });
    expect(url.href).not.toContain(settings.KAKAO_REST_API_KEY);
    expect(init).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      headers: { Authorization: 'KakaoAK ' + settings.KAKAO_REST_API_KEY },
    });
    expect(init.body).toBeUndefined();
  });
  it('keeps 1801 seconds including walking instead of rounding or subtracting walking', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json(paths(route(1801, 'BUS', 1000)))),
    );
    expect(
      await provider().shortestSeconds(origin, destination, signal()),
    ).toBe(1801);
  });
  it.each(['NO_RESULTS', 'STARTNODES_NULL', 'ENDNODES_NULL'])(
    'asks the walking route when transit answers %s, and keeps no route when walking has none either',
    async (status) => {
      const fetcher = kakao({
        publictraffic: () => json({ status }),
        walk: vi
          .fn()
          .mockReturnValueOnce(json(walked(420)))
          .mockReturnValueOnce(json({ status: 'ROUTE_RESULT_NOT_FOUND' })),
      });
      const p = provider();
      expect(await p.shortestSeconds(origin, destination, signal())).toBe(420);
      expect(await p.shortestSeconds(origin, destination, signal())).toBeNull();
      expect(fetcher.mock.calls.map(([url]) => (url as URL).pathname)).toEqual([
        '/v2/routing/publictraffic',
        '/v2/routing/walk',
        '/v2/routing/publictraffic',
        '/v2/routing/walk',
      ]);
      const walk = fetcher.mock.calls[1]![0] as URL;
      expect(Object.fromEntries(walk.searchParams)).toMatchObject({
        start_x: '126.97',
        start_y: '37.5',
        end_x: '126.98',
        end_y: '37.51',
      });
    },
  );
  it('uses the walking time when transit lists no bus or subway route, and never for a usable one', async () => {
    const fetcher = kakao({
      publictraffic: vi
        .fn()
        .mockReturnValueOnce(json(paths(route(20, 'AIRPLANE'))))
        .mockReturnValueOnce(json(paths()))
        .mockReturnValueOnce(json(paths(route(1900)))),
      walk: () => json(walked(600)),
    });
    const p = provider();
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(600);
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(600);
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1900);
    expect(fetcher).toHaveBeenCalledTimes(5);
  });
  it('does not ask the walking route for a place too far to walk within any filter', async () => {
    const fetcher = kakao({
      publictraffic: () => json({ status: 'NO_RESULTS' }),
    });
    expect(
      await provider().shortestSeconds(
        origin,
        { longitude: 127.09, latitude: 37.5 },
        signal(),
      ),
    ).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('keeps the place without a route when the walking lookup fails, and fails only for a caller that gave up', async () => {
    kakao({
      publictraffic: () => json({ status: 'NO_RESULTS' }),
      walk: () => json({ status: 'INVALID_REQUEST' }),
    });
    expect(
      await provider().shortestSeconds(origin, destination, signal()),
    ).toBeNull();
    const caller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: URL, init: RequestInit) =>
        url.pathname.endsWith('/walk')
          ? new Promise((_resolve, reject) => {
              init.signal!.addEventListener('abort', () => reject(new Error()));
              caller.abort();
            })
          : Promise.resolve(json({ status: 'NO_RESULTS' })),
      ),
    );
    await expect(
      provider().shortestSeconds(origin, destination, caller.signal),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
  });
  it('counts a same-point answer as zero seconds in every mode without a second call', async () => {
    const fetcher = kakao({
      publictraffic: () => json({ status: 'EQUAL_POINTS' }),
      walk: () => json({ status: 'SAME_POINT' }),
      directions: () => json({ routes: [{ result_code: 104 }] }),
    });
    const p = provider();
    for (const mode of ['transit', 'walk', 'car'] as const)
      expect(await p.shortestSeconds(origin, origin, signal(), mode)).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it.each([
    ['walk', { status: 'START_LINK_NOT_FOUND' }],
    ['walk', { status: 'END_LINK_NOT_FOUND' }],
    ['walk', { status: 'TOO_FAR_AWAY' }],
    ['car', { routes: [{ result_code: 1 }] }],
    ['car', { routes: [{ result_code: 102 }] }],
    ['car', { routes: [{ result_code: 103 }] }],
  ] as const)(
    'keeps a %s answer without a road or path as no route, not zero: %j',
    async (mode, body) => {
      kakao({ walk: () => json(body), directions: () => json(body) });
      expect(
        await provider().shortestSeconds(origin, destination, signal(), mode),
      ).toBeNull();
    },
  );
  it.each([
    paths({ properties: { type: 'BUS', totalTime: '1800' } }),
    paths(route(-1)),
    paths(route(1.5)),
    paths({ properties: { totalTime: 1800 } }),
    {},
    { status: 'INVALID_REQUEST' },
    { code: -3 },
    { status: 'OK', routes: null },
  ])(
    'does not turn malformed responses or configuration failures into empty successes',
    async (body) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(body)));
      await expect(
        provider().shortestSeconds(origin, destination, signal()),
      ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    },
  );
  it.each([
    [400, 'TRANSIT_UNAVAILABLE'],
    [404, 'TRANSIT_UNAVAILABLE'],
    // Whatever body comes with it, a refused key or API is not worth a retry.
    [401, 'TRANSIT_NOT_CONFIGURED'],
    [403, 'TRANSIT_NOT_CONFIGURED'],
  ])(
    'sanitizes an HTTP %s failure as %s and asks again only when the caller does',
    async (status, code) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          json({ key: settings.KAKAO_REST_API_KEY }, status),
        )
        .mockResolvedValueOnce(json(paths(route(1200))));
      vi.stubGlobal('fetch', fetcher);
      const p = provider();
      const error = await p
        .shortestSeconds(origin, destination, signal())
        .catch((e) => e);
      expect(error.response.code).toBe(code);
      expect(JSON.stringify(error)).not.toContain(settings.KAKAO_REST_API_KEY);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(await p.shortestSeconds(origin, destination, signal())).toBe(1200);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );
  it('never reuses a previous request result, including no-path results', async () => {
    const fetcher = kakao({
      publictraffic: vi
        .fn()
        .mockReturnValueOnce(json(paths(route(1800))))
        .mockReturnValueOnce(json({ status: 'NO_RESULTS' }))
        .mockReturnValueOnce(json(paths(route(1900)))),
      walk: () => json({ status: 'ROUTE_RESULT_NOT_FOUND' }),
    });
    const p = provider();
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1800);
    expect(await p.shortestSeconds(origin, destination, signal())).toBeNull();
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1900);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('reserves a bounded budget atomically under concurrent calls and resets at Korean midnight', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T14:59:59Z'));
    const fetcher = vi
      .fn()
      .mockImplementation(async () => json(paths(route(1800))));
    vi.stubGlobal('fetch', fetcher);
    const p = provider({ TRANSIT_DAILY_CALL_LIMIT: 2 });
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        p.shortestSeconds(origin, destination, signal()),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(4);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(
      p.shortestSeconds(origin, destination, signal()),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_QUOTA_EXCEEDED' } });
    vi.setSystemTime(new Date('2026-11-22T15:00:00Z'));
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1800);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  describe('one more attempt for a route call that failed in passing', () => {
    const unavailable = { response: { code: 'TRANSIT_UNAVAILABLE' } };
    const quota = { response: { code: 'TRANSIT_QUOTA_EXCEEDED' } };
    /** A call that never answers until its signal aborts. */
    const hang = (_url: URL, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init.signal!.addEventListener('abort', () => reject(new Error()), {
          once: true,
        }),
      );
    it.each([
      [
        'a lost connection',
        () => Promise.reject(new TypeError('fetch failed')),
      ],
      ['a 5xx answer', () => Promise.resolve(json({ msg: 'down' }, 503))],
      [
        'a 5xx answer that is not JSON',
        async () => new Response('', { status: 502 }),
      ],
      ['a timeout', hang],
    ] as const)(
      'repeats once after %s and counts both attempts against the budget',
      async (_name, failure) => {
        const fetcher = vi
          .fn()
          .mockImplementationOnce(failure)
          .mockImplementation(async () => json(paths(route(1200))));
        vi.stubGlobal('fetch', fetcher);
        const p = provider({
          TRANSIT_DAILY_CALL_LIMIT: 3,
          TRANSIT_TIMEOUT_MS: 100,
        });
        expect(await p.shortestSeconds(origin, destination, signal())).toBe(
          1200,
        );
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(await p.shortestSeconds(origin, destination, signal())).toBe(
          1200,
        );
        await expect(
          p.shortestSeconds(origin, destination, signal()),
        ).rejects.toMatchObject(quota);
        expect(fetcher).toHaveBeenCalledTimes(3);
      },
    );
    it('gives up after the second failure and does not repeat a call the budget cannot pay for', async () => {
      const fetcher = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
      vi.stubGlobal('fetch', fetcher);
      await expect(
        provider().shortestSeconds(origin, destination, signal(), 'walk'),
      ).rejects.toMatchObject(unavailable);
      expect(fetcher).toHaveBeenCalledTimes(2);
      const p = provider({ TRANSIT_DAILY_CALL_LIMIT: 1 });
      for (let i = 0; i < 2; i++)
        await expect(
          p.shortestSeconds(origin, destination, signal(), 'car'),
        ).rejects.toMatchObject(quota);
      expect(fetcher).toHaveBeenCalledTimes(3);
    });
    it('leaves a transit place without a route when its walking lookup fails twice', async () => {
      const fetcher = kakao({
        publictraffic: () => json({ status: 'NO_RESULTS' }),
        walk: () => new Response('', { status: 502 }),
      });
      expect(
        await provider().shortestSeconds(origin, destination, signal()),
      ).toBeNull();
      expect(
        fetcher.mock.calls.map(([url]) => url.pathname.split('/').at(-1)),
      ).toEqual(['publictraffic', 'walk', 'walk']);
    });
    it.each([
      ['a quota answer', json({ code: -10, msg: 'quota' }, 400), quota],
      [
        'a refused key',
        json({ code: -401 }, 401),
        { response: { code: 'TRANSIT_NOT_CONFIGURED' } },
      ],
      ['HTTP 429', json({}, 429), unavailable],
      ['HTTP 400', json({ code: -2 }, 400), unavailable],
      ['an unexpected status in a 200', json({ status: 'ERROR' }), unavailable],
      ['a 200 that is not JSON', new Response('<html>'), unavailable],
    ])('never repeats after %s', async (_name, answer, failure) => {
      const fetcher = vi.fn().mockResolvedValue(answer);
      vi.stubGlobal('fetch', fetcher);
      await expect(
        provider().shortestSeconds(origin, destination, signal()),
      ).rejects.toMatchObject(failure);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('never repeats once the caller has given up, and never repeats an origin search', async () => {
      const fetcher = vi.fn(hang);
      vi.stubGlobal('fetch', fetcher);
      const caller = new AbortController();
      const pending = provider().shortestSeconds(
        origin,
        destination,
        caller.signal,
      );
      caller.abort();
      await expect(pending).rejects.toMatchObject(unavailable);
      expect(fetcher).toHaveBeenCalledTimes(1);
      fetcher.mockImplementation(() =>
        Promise.reject(new TypeError('fetch failed')),
      );
      await expect(provider().origins('동작구청', 20)).rejects.toMatchObject(
        unavailable,
      );
      // One address lookup and one keyword lookup, each sent once.
      expect(fetcher).toHaveBeenCalledTimes(3);
    });
  });
  it('blocks further requests after Kakao reports quota exhaustion, then rechecks on the next KST day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T14:59:59Z'));
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ code: -10, msg: 'quota' }, 400))
      .mockResolvedValueOnce(json(paths(route(1200))));
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    for (let i = 0; i < 2; i++)
      await expect(
        p.shortestSeconds(origin, destination, signal()),
      ).rejects.toMatchObject({ response: { code: 'TRANSIT_QUOTA_EXCEEDED' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-11-22T15:00:00Z'));
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1200);
  });
  it('cools down HTTP 429 responses for 30 seconds without caching any route', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({}, 429))
      .mockResolvedValueOnce(json(paths(route(1200))));
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    for (let i = 0; i < 2; i++)
      await expect(
        p.shortestSeconds(origin, destination, signal()),
      ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 30000);
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1200);
  });
  it('normalizes timeouts and cancellation without consuming budget for already-cancelled requests', async () => {
    const fetcher = vi.fn(
      (_url: URL, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          if (init.signal!.aborted) reject(new Error('aborted'));
          else
            init.signal!.addEventListener(
              'abort',
              () => reject(new Error('timeout')),
              { once: true },
            );
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    await expect(
      provider({ TRANSIT_TIMEOUT_MS: 100 }).shortestSeconds(
        origin,
        destination,
        signal(),
      ),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    // The timed-out call was sent a second time; a cancelled one is not sent.
    expect(fetcher).toHaveBeenCalledTimes(2);
    const p = provider({ TRANSIT_DAILY_CALL_LIMIT: 1 });
    await expect(
      p.shortestSeconds(origin, destination, AbortSignal.abort()),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('searches and restores stations with no key, but does not silently accept an old TMAP key for routing', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const p = provider({
      KAKAO_REST_API_KEY: '',
      TMAP_TRANSIT_API_KEY: 'obsolete-test-only',
    });
    const matches = await p.search('흑석', 20);
    expect(matches.length).toBeGreaterThan(0);
    expect(
      await provider({ KAKAO_REST_API_KEY: '' }).station(matches[0]!.id),
    ).toEqual(matches[0]);
    expect(() => p.ensureRouting()).toThrow(
      'KAKAO_REST_API_KEY is not configured',
    );
    expect(() =>
      provider({ KAKAO_REST_API_KEY: '   ' }).ensureRouting(),
    ).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('address origins and additional routing modes', () => {
  it('looks up addresses and places with Korean text and returns selectable WGS84 coordinates', async () => {
    const address = {
      address_name: '강원특별자치도 평창군 평창읍',
      x: '128.39',
      y: '37.37',
    };
    const place = {
      ...address,
      id: '42',
      place_name: '평창군청',
      road_address_name: '강원특별자치도 평창군 군청길 77',
    };
    const fetcher = vi.fn((url: URL) => {
      expect(url.searchParams.get('query')).toBe('평창군');
      const isKeyword = url.pathname.endsWith('/keyword.json');
      expect(url.searchParams.get('size')).toBe(isKeyword ? '15' : '20');
      return Promise.resolve(
        json({ documents: isKeyword ? [place, place] : [address] }),
      );
    });
    vi.stubGlobal('fetch', fetcher);
    const items = await provider().origins('평창군', 20);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      name: address.address_name,
      longitude: 128.39,
      latitude: 37.37,
    });
    expect(items[1]).toMatchObject({
      id: 'place:42',
      name: place.place_name,
      address: place.road_address_name,
    });
  });
  it.each([
    [403, -3],
    [403, -5],
    [401, -401],
  ])(
    'reports missing API access (%i/%i) as a configuration issue',
    async (status, code) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ code }, status)));
      await expect(
        provider().shortestSeconds(origin, destination, signal(), 'car'),
      ).rejects.toMatchObject({
        response: { code: 'TRANSIT_NOT_CONFIGURED' },
      });
    },
  );
  it('gets walking time from the walking route, including no-path and malformed responses', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        json({ status: 'OK', route: { properties: { totalTime: 1801 } } }),
      )
      .mockResolvedValueOnce(json({ status: 'ROUTE_RESULT_NOT_FOUND' }))
      .mockResolvedValueOnce(json({ status: 'OK', route: {} }));
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    expect(await p.shortestSeconds(origin, destination, signal(), 'walk')).toBe(
      1801,
    );
    expect((fetcher.mock.calls[0][0] as URL).pathname).toBe('/v2/routing/walk');
    expect(
      await p.shortestSeconds(origin, destination, signal(), 'walk'),
    ).toBeNull();
    await expect(
      p.shortestSeconds(origin, destination, signal(), 'walk'),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
  });
  it('requests a time-priority car route and distinguishes an unreachable road from an unexpected error', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        json({ routes: [{ result_code: 0, summary: { duration: 1625 } }] }),
      )
      .mockResolvedValueOnce(json({ routes: [{ result_code: 102 }] }))
      .mockResolvedValueOnce(json({ routes: [{ result_code: 999 }] }));
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    expect(await p.shortestSeconds(origin, destination, signal(), 'car')).toBe(
      1625,
    );
    const url = fetcher.mock.calls[0][0] as URL;
    expect(url.origin + url.pathname).toBe(
      'https://apis-navi.kakaomobility.com/v1/directions',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      origin: '126.97,37.5',
      destination: '126.98,37.51',
      priority: 'TIME',
      summary: 'true',
    });
    expect(
      await p.shortestSeconds(origin, destination, signal(), 'car'),
    ).toBeNull();
    await expect(
      p.shortestSeconds(origin, destination, signal(), 'car'),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
  });
});

describe('one budget, quota block and cooldown per Kakao product', () => {
  const quota = { code: 'TRANSIT_QUOTA_EXCEEDED' };
  const answers = () => ({
    publictraffic: () => json(paths(route(1200))),
    walk: () => json(walked(600)),
    directions: () =>
      json({ routes: [{ result_code: 0, summary: { duration: 900 } }] }),
    'address.json': () => json({ documents: [] }),
    'keyword.json': () => json({ documents: [] }),
  });
  const time = (p: HttpTransitProvider, mode: 'transit' | 'walk' | 'car') =>
    p.shortestSeconds(origin, destination, signal(), mode);

  it('keeps origin search working after a routing budget is used up, and each routing product on its own count', async () => {
    const fetcher = kakao(answers());
    const p = provider({ TRANSIT_DAILY_CALL_LIMIT: 1 });
    for (const mode of ['transit', 'walk', 'car'] as const) {
      expect(await time(p, mode)).not.toBeNull();
      await expect(time(p, mode)).rejects.toMatchObject({ response: quota });
    }
    expect(await p.origins('동작구청', 20)).toEqual([]);
    expect(await p.origins('동작구청', 20)).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(7);
  });
  it('gives origin search its own limit, which never stops routing', async () => {
    const fetcher = kakao(answers());
    const p = provider({ TRANSIT_SEARCH_DAILY_CALL_LIMIT: 2 });
    expect(await p.origins('동작구청', 20)).toEqual([]);
    await expect(p.origins('동작구청', 20)).rejects.toMatchObject({
      response: quota,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await time(p, 'transit')).toBe(1200);
  });
  it('blocks only the product whose quota Kakao reports as used up', async () => {
    const fetcher = kakao({
      ...answers(),
      directions: () => json({ code: -10, msg: 'quota' }, 400),
    });
    const p = provider();
    for (let i = 0; i < 2; i++)
      await expect(time(p, 'car')).rejects.toMatchObject({ response: quota });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await time(p, 'transit')).toBe(1200);
    expect(await time(p, 'walk')).toBe(600);
    expect(await p.origins('동작구청', 20)).toEqual([]);
  });
  it('cools down only the product that answered 429', async () => {
    vi.useFakeTimers();
    const fetcher = kakao({
      ...answers(),
      'keyword.json': () => json({}, 429),
    });
    const p = provider();
    for (let i = 0; i < 2; i++)
      await expect(p.origins('동작구청', 20)).rejects.toMatchObject({
        response: { code: 'TRANSIT_UNAVAILABLE' },
      });
    // The second search is refused before either lookup is sent.
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const mode of ['transit', 'walk', 'car'] as const)
      expect(await time(p, mode)).not.toBeNull();
  });
  it('leaves a place without a route while its walking lookup is quota-blocked, and never fails transit for it', async () => {
    const fetcher = kakao({
      publictraffic: vi
        .fn()
        .mockReturnValueOnce(json({ status: 'NO_RESULTS' }))
        .mockReturnValueOnce(json({ status: 'NO_RESULTS' }))
        .mockReturnValueOnce(json(paths(route(1500)))),
      walk: () => json({ code: -10, msg: 'quota' }, 400),
    });
    const p = provider();
    // Transit answered in full; only the extra lookup is missing.
    for (let i = 0; i < 2; i++) expect(await time(p, 'transit')).toBeNull();
    expect(await time(p, 'transit')).toBe(1500);
    // Asked for a walking time, the blocked product is the answer and fails.
    await expect(time(p, 'walk')).rejects.toMatchObject({ response: quota });
    expect(
      fetcher.mock.calls.filter(([url]) => url.pathname.endsWith('/walk')),
    ).toHaveLength(1);
  });
});

describe('a trace of every failed Kakao call, without the request', () => {
  const lines = () => warned.mock.calls.map(([line]) => String(line));
  const failing = async (
    answer: () => Promise<Response>,
    run: (p: HttpTransitProvider) => Promise<unknown>,
    env = {},
  ) => {
    vi.stubGlobal('fetch', vi.fn(answer));
    await run(provider({ TRANSIT_TIMEOUT_MS: 100, ...env })).catch(() => {});
    // An origin search sends two lookups; let the slower one finish too.
    await new Promise((resolve) => setTimeout(resolve, 20));
    return lines();
  };
  const timed =
    (mode: 'transit' | 'walk' | 'car') => (p: HttpTransitProvider) =>
      p.shortestSeconds(origin, destination, signal(), mode);

  it('names the product, the HTTP status and the error code or type Kakao gave', async () => {
    expect(
      await failing(
        async () => json({ code: -401, msg: 'ip mismatched' }, 401),
        timed('transit'),
      ),
    ).toEqual([
      'Kakao call failed | product=transit reason=refused http=401 code=-401',
    ]);
    warned.mockClear();
    expect(
      await failing(
        async () =>
          json(
            { errorType: 'AccessDeniedError', message: 'query=동작구청' },
            403,
          ),
        (p) => p.origins('동작구청', 20),
      ),
    ).toEqual(
      Array(2).fill(
        'Kakao call failed | product=search reason=refused http=403 type=AccessDeniedError',
      ),
    );
    warned.mockClear();
    expect(
      await failing(
        async () =>
          json({ code: -10, msg: 'API limit has been exceeded.' }, 400),
        timed('car'),
      ),
    ).toEqual([
      'Kakao call failed | product=car reason=quota http=400 code=-10',
    ]);
    warned.mockClear();
    expect(await failing(async () => json({}, 429), timed('walk'))).toEqual([
      'Kakao call failed | product=walk reason=rate-limited http=429',
    ]);
  });
  it('tells a timeout, a lost connection and a 5xx apart, once for each attempt', async () => {
    expect(
      await failing(
        (_url?: URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) =>
            init!.signal!.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'TimeoutError')),
            ),
          ),
        timed('walk'),
      ),
    ).toEqual(
      Array(2).fill(
        'Kakao call failed | product=walk reason=timeout error=TimeoutError',
      ),
    );
    warned.mockClear();
    expect(
      await failing(
        () =>
          Promise.reject(
            new TypeError('fetch failed', {
              cause: Object.assign(new Error('read 126.97'), {
                code: 'ECONNRESET',
              }),
            }),
          ),
        timed('transit'),
      ),
    ).toEqual(
      Array(2).fill(
        'Kakao call failed | product=transit reason=network error=TypeError cause=ECONNRESET',
      ),
    );
    warned.mockClear();
    expect(
      await failing(
        async () => new Response('', { status: 502 }),
        timed('car'),
      ),
    ).toEqual(
      Array(2).fill(
        'Kakao call failed | product=car reason=server-error http=502',
      ),
    );
  });
  it('names an answer it cannot read by its status or result code only', async () => {
    expect(
      await failing(
        async () => json({ status: 'INVALID_REQUEST', message: '126.97' }),
        timed('transit'),
      ),
    ).toEqual([
      'Kakao call failed | product=transit reason=unexpected-answer http=200 status=INVALID_REQUEST',
    ]);
    warned.mockClear();
    expect(
      await failing(
        async () => json({ routes: [{ result_code: 999 }] }),
        timed('car'),
      ),
    ).toEqual([
      'Kakao call failed | product=car reason=unexpected-answer http=200 result=999',
    ]);
    warned.mockClear();
    expect(
      await failing(
        async () => json({ documents: [{ x: 'east' }] }),
        (p) => p.origins('동작구청', 20),
      ),
    ).toEqual(
      Array(2).fill(
        'Kakao call failed | product=search reason=unexpected-answer http=200',
      ),
    );
  });
  it('writes the used-up daily budget once, and nothing for a result or a place without a route', async () => {
    kakao({
      publictraffic: () => json({ status: 'NO_RESULTS' }),
      walk: () => json({ status: 'ROUTE_RESULT_NOT_FOUND' }),
      directions: () => json({ routes: [{ result_code: 104 }] }),
    });
    const p = provider({ TRANSIT_DAILY_CALL_LIMIT: 1 });
    expect(await timed('transit')(p)).toBeNull();
    expect(await timed('car')(p)).toBe(0);
    expect(warned).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) await timed('car')(p).catch(() => {});
    expect(lines()).toEqual([
      'Kakao call failed | product=car reason=daily-budget-used',
    ]);
  });
  it('never writes the key, the search text, a coordinate or a message from Kakao', async () => {
    const secret = [
      settings.KAKAO_REST_API_KEY,
      '동작구청',
      '126.9',
      '37.5',
      'echo',
    ];
    const answers = [
      async () =>
        json({ code: -3, msg: 'echo 동작구청 126.97 route-test-only' }, 403),
      async () =>
        json({ errorType: '126.97', status: '37.51', code: 'echo' }, 400),
      async () => new Response('echo route-test-only 126.97', { status: 500 }),
      () =>
        Promise.reject(
          Object.assign(new Error('echo 126.97,37.5'), {
            name: 'echo 37.5',
            cause: { code: '126.97' },
          }),
        ),
    ];
    for (const answer of answers) {
      await failing(answer, timed('transit'));
      await failing(answer, timed('car'));
      await failing(answer, (p) => p.origins('동작구청', 20));
    }
    expect(lines().length).toBeGreaterThan(12);
    for (const line of lines())
      for (const value of secret) expect(line).not.toContain(value);
  });
});
