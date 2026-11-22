import { afterEach, describe, expect, it, vi } from 'vitest';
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
const signal = () => new AbortController().signal;
afterEach(() => {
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
  it.each(['NO_RESULTS', 'STARTNODES_NULL', 'ENDNODES_NULL', 'EQUAL_POINTS'])(
    'handles explicit %s as no usable transit route, never a fabricated zero-minute route',
    async (status) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ status })));
      expect(
        await provider().shortestSeconds(origin, destination, signal()),
      ).toBeNull();
    },
  );
  it('accepts an empty route list and excludes non-local transport', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json(paths(route(20, 'AIRPLANE'))))
      .mockResolvedValueOnce(json(paths()));
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    expect(await p.shortestSeconds(origin, destination, signal())).toBeNull();
    expect(await p.shortestSeconds(origin, destination, signal())).toBeNull();
  });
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
  it.each([401, 403, 503])(
    'sanitizes HTTP %s failures and retries only when the caller requests again',
    async (status) => {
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
      expect(error.response.code).toBe('TRANSIT_UNAVAILABLE');
      expect(JSON.stringify(error)).not.toContain(settings.KAKAO_REST_API_KEY);
      expect(await p.shortestSeconds(origin, destination, signal())).toBe(1200);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );
  it('never reuses a previous request result, including no-path results', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json(paths(route(1800))))
      .mockResolvedValueOnce(json({ status: 'NO_RESULTS' }))
      .mockResolvedValueOnce(json(paths(route(1900))));
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1800);
    expect(await p.shortestSeconds(origin, destination, signal())).toBeNull();
    expect(await p.shortestSeconds(origin, destination, signal())).toBe(1900);
    expect(fetcher).toHaveBeenCalledTimes(3);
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
  it('counts failed attempts and never retries automatically', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('network'));
    vi.stubGlobal('fetch', fetcher);
    const p = provider({ TRANSIT_DAILY_CALL_LIMIT: 1 });
    await expect(
      p.shortestSeconds(origin, destination, signal()),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    await expect(
      p.shortestSeconds(origin, destination, signal()),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_QUOTA_EXCEEDED' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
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
    const p = provider({ TRANSIT_DAILY_CALL_LIMIT: 1 });
    await expect(
      p.shortestSeconds(origin, destination, AbortSignal.abort()),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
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
