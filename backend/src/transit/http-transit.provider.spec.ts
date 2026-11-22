import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { HttpTransitProvider } from './http-transit.provider.js';
import { validateEnvironment } from '../config/env.validation.js';
const origin = { longitude: 126.97, latitude: 37.5 };
const destination = { longitude: 126.98, latitude: 37.51 };
const settings = {
  ODSAY_API_KEY: 'station-test-only',
  TMAP_TRANSIT_API_KEY: 'route-test-only',
};
const provider = (env = {}) =>
  new HttpTransitProvider(
    new ConfigService(validateEnvironment({ ...settings, ...env })),
  );
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const station = (id = 222, line = '2호선') => ({
  stationClass: 2,
  stationID: id,
  stationName: '같은역',
  laneName: line,
  x: '126.97',
  y: '37.5',
});
const route = (totalTime: number, pathType = 1, totalWalkTime = 120) => ({
  totalTime,
  pathType,
  totalWalkTime,
});
const paths = (...items: unknown[]) => ({
  metaData: { plan: { itineraries: items } },
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('ODsay station selection and TMAP transit contract', () => {
  it('requests only subway stations and retains distinct IDs and lines for the same name', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        json({
          result: {
            totalCount: 3,
            station: [station(), station(999, '9호선'), { stationClass: 1 }],
          },
        }),
      );
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    expect(await p.search('같은역', 20)).toEqual([
      { id: 'odsay:222', name: '같은역', line: '2호선', ...origin },
      { id: 'odsay:999', name: '같은역', line: '9호선', ...origin },
    ]);
    const url = fetcher.mock.calls[0]![0] as URL;
    expect(url.origin).toBe('https://api.odsay.com');
    expect(url.pathname).toBe('/v1/api/searchStation');
    expect(url.searchParams.get('stationClass')).toBe('2');
    expect(url.searchParams.get('stationName')).toBe('같은역');
    expect(url.searchParams.get('displayCnt')).toBe('20');
    expect(await p.station('odsay:999')).toMatchObject({
      id: 'odsay:999',
      line: '9호선',
    });
    await p.search('같은역', 20);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('resolves a saved station ID without a previous search or local persistence', async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ result: station() }));
    vi.stubGlobal('fetch', fetcher);
    expect(await provider().station('odsay:222')).toEqual({
      id: 'odsay:222',
      name: '같은역',
      line: '2호선',
      ...origin,
    });
    expect(
      (fetcher.mock.calls[0]![0] as URL).searchParams.get('stationID'),
    ).toBe('222');
  });
  it('keeps the provider total time in seconds, including walking, and takes the minimum local-transit path', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        json(
          paths(
            route(1801, 1, 401),
            route(1800, 3, 900),
            route(1900, 2),
            route(1200, 4),
            route(500, 6),
          ),
        ),
      );
    vi.stubGlobal('fetch', fetcher);
    expect(
      await provider().shortestSeconds(
        origin,
        destination,
        new AbortController().signal,
      ),
    ).toBe(1800);
    const [url, init] = fetcher.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe('https://apis.openapi.sk.com/transit/routes/sub');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      appKey: settings.TMAP_TRANSIT_API_KEY,
    });
    expect(JSON.parse(init.body as string)).toEqual({
      startX: '126.97',
      startY: '37.5',
      endX: '126.98',
      endY: '37.51',
      count: 10,
      format: 'json',
    });
  });
  it('does not round down one second over the threshold or subtract walking', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json(paths(route(1801, 2, 1000)))),
    );
    expect(
      await provider().shortestSeconds(
        origin,
        destination,
        new AbortController().signal,
      ),
    ).toBe(1801);
  });
  it.each([11, 12, 13, 14])(
    'represents explicit no-path status %s as unknown arrival, not zero minutes',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(json({ result: { status } })),
      );
      expect(
        await provider().shortestSeconds(
          origin,
          destination,
          new AbortController().signal,
        ),
      ).toBeNull();
    },
  );
  it('excludes non-bus/subway routes and accepts an explicit empty itinerary list', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json(paths(route(200, 5))))
      .mockResolvedValueOnce(json(paths()));
    vi.stubGlobal('fetch', fetcher);
    const p = provider({ TRANSIT_CACHE_TTL_SECONDS: 0 });
    expect(
      await p.shortestSeconds(
        origin,
        destination,
        new AbortController().signal,
      ),
    ).toBeNull();
    expect(
      await p.shortestSeconds(
        origin,
        destination,
        new AbortController().signal,
      ),
    ).toBeNull();
  });
  it.each([
    paths({ pathType: 1, totalTime: '1800', totalWalkTime: 120 }),
    paths(route(-1)),
    paths(route(100, 1, 101)),
    paths({ totalTime: 1800 }),
    {},
    { result: { status: 31 } },
  ])(
    'does not turn malformed routes or provider errors into an empty result',
    async (body) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(body)));
      await expect(
        provider().shortestSeconds(
          origin,
          destination,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    },
  );
  it.each([429, 401, 503])(
    'does not cache HTTP %s failures or expose provider credentials',
    async (status) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          json({ key: settings.TMAP_TRANSIT_API_KEY }, status),
        )
        .mockResolvedValueOnce(json(paths(route(1200))));
      vi.stubGlobal('fetch', fetcher);
      const p = provider();
      const error = await p
        .shortestSeconds(origin, destination, new AbortController().signal)
        .catch((e) => e);
      expect(error.response.code).toBe('TRANSIT_UNAVAILABLE');
      expect(JSON.stringify(error)).not.toContain(
        settings.TMAP_TRANSIT_API_KEY,
      );
      expect(
        await p.shortestSeconds(
          origin,
          destination,
          new AbortController().signal,
        ),
      ).toBe(1200);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );
  it('bounds cached route freshness and includes destination coordinates in the cache key', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockImplementation(async () => json(paths(route(1800))));
    vi.stubGlobal('fetch', fetcher);
    const p = provider({ TRANSIT_CACHE_TTL_SECONDS: 1 });
    await p.shortestSeconds(origin, destination, new AbortController().signal);
    await p.shortestSeconds(origin, destination, new AbortController().signal);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await p.shortestSeconds(
      origin,
      { ...destination, latitude: 37.52 },
      new AbortController().signal,
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 1001);
    await p.shortestSeconds(origin, destination, new AbortController().signal);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('normalizes timeout and caller cancellation as retryable provider unavailability', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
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
      ),
    );
    await expect(
      provider({ TRANSIT_TIMEOUT_MS: 100 }).shortestSeconds(
        origin,
        destination,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
    await expect(
      provider().shortestSeconds(origin, destination, AbortSignal.abort()),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_UNAVAILABLE' } });
  });
  it('requires only ODsay for station search, and both keys for routing, without fetching when missing', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(
      provider({ ODSAY_API_KEY: '' }).search('흑석', 20),
    ).rejects.toMatchObject({ response: { code: 'TRANSIT_NOT_CONFIGURED' } });
    expect(() =>
      provider({ TMAP_TRANSIT_API_KEY: '' }).ensureRouting(),
    ).toThrow('Transit service keys are not configured');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('distinguishes empty search, unknown station and malformed station coordinates', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ result: { totalCount: 0 } }))
      .mockResolvedValueOnce(json({ error: [{ code: '-99' }] }))
      .mockResolvedValueOnce(json({ result: { ...station(), x: null } }));
    vi.stubGlobal('fetch', fetcher);
    const p = provider();
    expect(await p.search('없는역', 20)).toEqual([]);
    expect(await p.station('odsay:999')).toBeNull();
    await expect(p.station('odsay:222')).rejects.toMatchObject({
      response: { code: 'TRANSIT_UNAVAILABLE' },
    });
  });
});
