import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StationCatalog } from './station-catalog.js';
import type { Coordinates, TransitProvider } from './transit.types.js';

type Json = Record<string, unknown>;
const record = (v: unknown): Json | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Json)
    : undefined;
const kstDay = () => Math.floor((Date.now() + 9 * 60 * 60 * 1000) / 86400000);
export function transitUnavailable() {
  return new ServiceUnavailableException({
    code: 'TRANSIT_UNAVAILABLE',
    message: 'Transit provider is unavailable; retry later',
  });
}
function quotaExceeded() {
  return new ServiceUnavailableException({
    code: 'TRANSIT_QUOTA_EXCEEDED',
    message:
      'Transit request allowance is exhausted; retry after the allowance resets',
  });
}

/** Kakao responses are used for this request only; no response/TTL cache. */
@Injectable()
export class HttpTransitProvider implements TransitProvider {
  private usageDay = kstDay();
  private calls = 0;
  private quotaBlocked = false;
  private cooldownUntil = 0;
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(StationCatalog) private readonly catalog: StationCatalog,
  ) {}
  ensureRouting() {
    this.apiKey();
  }
  private apiKey() {
    const value = this.config.get<string>('KAKAO_REST_API_KEY');
    if (!value?.trim())
      throw new ServiceUnavailableException({
        code: 'TRANSIT_NOT_CONFIGURED',
        message: 'KAKAO_REST_API_KEY is not configured',
      });
    return value.trim();
  }
  private reserveCall() {
    const day = kstDay();
    if (day !== this.usageDay) {
      this.usageDay = day;
      this.calls = 0;
      this.quotaBlocked = false;
    }
    if (
      this.quotaBlocked ||
      this.calls >= (this.config.get<number>('TRANSIT_DAILY_CALL_LIMIT') ?? 900)
    )
      throw quotaExceeded();
    if (Date.now() < this.cooldownUntil) throw transitUnavailable();
    // Reserve synchronously before fetch. Failed requests also consume budget.
    this.calls++;
  }
  async search(query: string, limit: number) {
    return this.catalog.search(query, limit);
  }
  async station(id: string) {
    return this.catalog.station(id);
  }
  async shortestSeconds(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
  ) {
    const apiKey = this.apiKey();
    if (signal.aborted) throw transitUnavailable();
    this.reserveCall();
    const url = new URL('https://dapi.kakao.com/v2/routing/publictraffic');
    url.search = new URLSearchParams({
      start_x: String(origin.longitude),
      start_y: String(origin.latitude),
      end_x: String(destination.longitude),
      end_y: String(destination.latitude),
      input_coord: 'WGS84',
      output_coord: 'WGS84',
    }).toString();
    let response: Response, body: Json | undefined;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `KakaoAK ${apiKey}`,
          Accept: 'application/json',
        },
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(
            this.config.get<number>('TRANSIT_TIMEOUT_MS') ?? 3000,
          ),
        ]),
      });
      if (response.status === 429) this.cooldownUntil = Date.now() + 30000;
      body = record(await response.json());
    } catch {
      throw transitUnavailable();
    }
    if (body?.code === -10) {
      this.quotaBlocked = true;
      throw quotaExceeded();
    }
    if (!response.ok || !body || body.code !== undefined)
      throw transitUnavailable();
    if (
      [
        'NO_RESULTS',
        'STARTNODES_NULL',
        'ENDNODES_NULL',
        'EQUAL_POINTS',
      ].includes(body.status as string)
    )
      return null;
    if (body.status !== 'OK' || !Array.isArray(body.routes))
      throw transitUnavailable();
    const seconds: number[] = [];
    for (const value of body.routes) {
      const path = record(record(value)?.properties);
      if (!path || typeof path.type !== 'string') throw transitUnavailable();
      if (!['BUS', 'SUBWAY', 'BUS_AND_SUBWAY'].includes(path.type)) continue;
      // Route totalTime includes walking. Do not add/subtract walking steps.
      if (
        !Number.isSafeInteger(path.totalTime) ||
        (path.totalTime as number) < 0
      )
        throw transitUnavailable();
      seconds.push(path.totalTime as number);
    }
    return seconds.length ? Math.min(...seconds) : null;
  }
}
