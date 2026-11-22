import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { coordinates } from './transit.types.js';
import type {
  Coordinates,
  TransitProvider,
  TransitStation,
} from './transit.types.js';

type Json = Record<string, unknown>;
const record = (v: unknown): Json | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Json)
    : undefined;
const numeric = (v: unknown): number =>
  typeof v === 'number'
    ? v
    : typeof v === 'string' && v.trim() !== ''
      ? Number(v)
      : NaN;
const errorCode = (body: Json) =>
  numeric(
    (
      record(body.error) ??
      (Array.isArray(body.error) ? record(body.error[0]) : undefined)
    )?.code,
  );
export function transitUnavailable() {
  return new ServiceUnavailableException({
    code: 'TRANSIT_UNAVAILABLE',
    message: 'Transit provider is unavailable; retry later',
  });
}
/** Bounded, expiring public-data cache. Failures are never stored. */
class Cache<T> {
  private readonly entries = new Map<string, { until: number; value: T }>();
  get(key: string): { value: T } | undefined {
    const item = this.entries.get(key);
    if (!item) return;
    if (item.until <= Date.now()) {
      this.entries.delete(key);
      return;
    }
    return item;
  }
  set(key: string, value: T, ttl: number) {
    if (this.entries.size >= 1000)
      this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { value, until: Date.now() + ttl * 1000 });
  }
}
@Injectable()
export class HttpTransitProvider implements TransitProvider {
  private readonly stations = new Cache<TransitStation>();
  private readonly searches = new Cache<TransitStation[]>();
  private readonly routes = new Cache<number | null>();
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}
  ensureRouting() {
    this.key('ODSAY_API_KEY');
    this.key('TMAP_TRANSIT_API_KEY');
  }
  private key(name: string) {
    const value = this.config.get<string>(name);
    if (!value)
      throw new ServiceUnavailableException({
        code: 'TRANSIT_NOT_CONFIGURED',
        message: 'Transit service keys are not configured',
      });
    return value;
  }
  private async json(
    url: URL,
    init: RequestInit = {},
    signal?: AbortSignal,
  ): Promise<Json> {
    try {
      const timeout = AbortSignal.timeout(
        this.config.get<number>('TRANSIT_TIMEOUT_MS') ?? 3000,
      );
      const response = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) throw transitUnavailable();
      const body: unknown = await response.json();
      const result = record(body);
      if (!result) throw transitUnavailable();
      return result;
    } catch {
      throw transitUnavailable();
    }
  }
  private async odsay(endpoint: string, params: Record<string, string>) {
    const url = new URL(`https://api.odsay.com/v1/api/${endpoint}`);
    url.search = new URLSearchParams({
      ...params,
      apiKey: this.key('ODSAY_API_KEY'),
      output: 'json',
      lang: '0',
    }).toString();
    return this.json(url);
  }
  private parseStation(value: unknown): TransitStation {
    const row = record(value);
    const id = numeric(row?.stationID);
    const point = coordinates({
      longitude: numeric(row?.x),
      latitude: numeric(row?.y),
    });
    if (
      !row ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !point ||
      typeof row.stationName !== 'string' ||
      !row.stationName.trim() ||
      typeof row.laneName !== 'string' ||
      !row.laneName.trim()
    )
      throw transitUnavailable();
    return {
      id: `odsay:${id}`,
      name: row.stationName,
      line: row.laneName,
      ...point,
    };
  }
  async search(query: string, limit: number) {
    this.key('ODSAY_API_KEY');
    const key = JSON.stringify([query, limit]);
    const cached = this.searches.get(key);
    if (cached) return cached.value;
    const body = await this.odsay('searchStation', {
      stationName: query,
      stationClass: '2',
      displayCnt: String(limit),
      startNO: '1',
    });
    if (errorCode(body) === -99) return [];
    const result = record(body.result);
    if (
      body.error ||
      !result ||
      !Number.isInteger(result.totalCount) ||
      (result.totalCount as number) < 0
    )
      throw transitUnavailable();
    const rows = result.station;
    if (result.totalCount === 0) {
      this.searches.set(key, [], 60);
      return [];
    }
    if (!Array.isArray(rows) || rows.length === 0) throw transitUnavailable();
    const items = rows
      .filter((row) => numeric(record(row)?.stationClass) === 2)
      .map((row) => this.parseStation(row))
      .slice(0, limit);
    for (const item of items) this.stations.set(item.id, item, 3600);
    this.searches.set(key, items, 60);
    return items;
  }
  async station(id: string) {
    this.key('ODSAY_API_KEY');
    const cached = this.stations.get(id);
    if (cached) return cached.value;
    const body = await this.odsay('subwayStationInfo', {
      stationID: id.slice(6),
    });
    if (errorCode(body) === -99) return null;
    if (body.error) throw transitUnavailable();
    const item = this.parseStation(body.result);
    if (item.id !== id) throw transitUnavailable();
    this.stations.set(item.id, item, 3600);
    return item;
  }
  async shortestSeconds(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
  ) {
    const apiKey = this.key('TMAP_TRANSIT_API_KEY');
    const key = JSON.stringify([
      origin.longitude,
      origin.latitude,
      destination.longitude,
      destination.latitude,
    ]);
    const cached = this.routes.get(key);
    if (cached) return cached.value;
    const body = await this.json(
      new URL('https://apis.openapi.sk.com/transit/routes/sub'),
      {
        method: 'POST',
        headers: {
          appKey: apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          startX: String(origin.longitude),
          startY: String(origin.latitude),
          endX: String(destination.longitude),
          endY: String(destination.latitude),
          count: 10,
          format: 'json',
        }),
      },
      signal,
    );
    const error = record(body.result);
    if (error) {
      if ([11, 12, 13, 14].includes(numeric(error.status))) {
        this.routes.set(
          key,
          null,
          this.config.get<number>('TRANSIT_CACHE_TTL_SECONDS') ?? 120,
        );
        return null;
      }
      throw transitUnavailable();
    }
    const plan = record(record(body.metaData)?.plan);
    if (!Array.isArray(plan?.itineraries)) throw transitUnavailable();
    const seconds: number[] = [];
    for (const value of plan.itineraries) {
      const path = record(value);
      if (!path || !Number.isInteger(path.pathType)) throw transitUnavailable();
      if (![1, 2, 3].includes(path.pathType as number)) continue;
      // Provider totalTime already includes access, transfer and egress walking.
      if (
        !Number.isSafeInteger(path.totalTime) ||
        (path.totalTime as number) < 0 ||
        !Number.isSafeInteger(path.totalWalkTime) ||
        (path.totalWalkTime as number) < 0 ||
        (path.totalWalkTime as number) > (path.totalTime as number)
      )
        throw transitUnavailable();
      seconds.push(path.totalTime as number);
    }
    const answer = seconds.length ? Math.min(...seconds) : null;
    this.routes.set(
      key,
      answer,
      this.config.get<number>('TRANSIT_CACHE_TTL_SECONDS') ?? 120,
    );
    return answer;
  }
}
