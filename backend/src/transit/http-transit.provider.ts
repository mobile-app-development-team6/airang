import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StationCatalog } from './station-catalog.js';
import { createHash } from 'node:crypto';
import { coordinates } from './transit.types.js';
import type {
  Coordinates,
  TransitProvider,
  TransitMode,
  TravelOrigin,
} from './transit.types.js';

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

/** The Kakao products called here. Each one has its own quota at Kakao. */
type Product = 'search' | 'transit' | 'walk' | 'car';
type Usage = {
  day: number;
  calls: number;
  quotaBlocked: boolean;
  cooldownUntil: number;
  budgetNoted: boolean;
};
const word = (value: unknown, pattern: RegExp) =>
  typeof value === 'string' && pattern.test(value) ? value : undefined;
const integer = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;

/** Kakao responses are used for this request only; no response/TTL cache. */
@Injectable()
export class HttpTransitProvider implements TransitProvider {
  private readonly logger = new Logger(HttpTransitProvider.name);
  // Budget, quota block and 429 cooldown are kept per product, so that one
  // exhausted or refused product does not stop the others.
  private readonly usage = new Map<Product, Usage>();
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
  /**
   * Leaves a trace of a failed call: the product, the HTTP status and Kakao's
   * own error code, error type or answer status. The key, the request (search
   * text, coordinates) and Kakao's message, which can quote the request, are
   * never written; an error contributes only its class and system code.
   */
  private note(
    product: Product,
    reason: string,
    answer?: { status?: number; body?: Json; error?: unknown },
  ) {
    const { status, body, error } = answer ?? {};
    const failure = record(error);
    const route = Array.isArray(body?.routes) ? record(body.routes[0]) : null;
    const fields: Record<string, string | number | undefined> = {
      http: status,
      code: integer(body?.code),
      type: word(body?.errorType, /^[A-Za-z]{1,40}$/),
      status: word(body?.status, /^[A-Z_]{1,40}$/),
      result: integer(route?.result_code),
      error: word(failure?.name, /^[A-Za-z0-9_]{1,60}$/),
      cause: word(record(failure?.cause)?.code, /^[A-Za-z0-9_]{1,40}$/),
    };
    let line = `Kakao call failed | product=${product} reason=${reason}`;
    for (const [name, value] of Object.entries(fields))
      if (value !== undefined) line += ` ${name}=${value}`;
    this.logger.warn(line);
  }
  private reserveCall(product: Product) {
    const day = kstDay();
    let use = this.usage.get(product);
    if (use?.day !== day) {
      use = {
        day,
        calls: 0,
        quotaBlocked: false,
        cooldownUntil: use?.cooldownUntil ?? 0,
        budgetNoted: false,
      };
      this.usage.set(product, use);
    }
    const limit =
      product === 'search'
        ? (this.config.get<number>('TRANSIT_SEARCH_DAILY_CALL_LIMIT') ?? 3000)
        : (this.config.get<number>('TRANSIT_DAILY_CALL_LIMIT') ?? 900);
    if (use.quotaBlocked) throw quotaExceeded();
    if (use.calls >= limit) {
      // Written once a day, by the call that first finds the budget used up.
      if (!use.budgetNoted) this.note(product, 'daily-budget-used');
      use.budgetNoted = true;
      throw quotaExceeded();
    }
    if (Date.now() < use.cooldownUntil) throw transitUnavailable();
    // Reserve synchronously before fetch. Failed requests also consume budget.
    use.calls++;
    return use;
  }
  async search(query: string, limit: number) {
    return this.catalog.search(query, limit);
  }
  async station(id: string) {
    return this.catalog.station(id);
  }
  /**
   * One Kakao answer. A route call that timed out, lost its connection or got
   * a 5xx is sent once more, inside the caller's deadline; the second attempt
   * reserves budget like any other call. Origin search is not repeated.
   */
  private async request(
    product: Product,
    url: URL,
    signal?: AbortSignal,
  ): Promise<Json> {
    const body = await this.attempt(product, url, signal);
    if (body) return body;
    if (product === 'search' || signal?.aborted) throw transitUnavailable();
    const again = await this.attempt(product, url, signal);
    if (again) return again;
    throw transitUnavailable();
  }
  /** Null is a failure worth one more attempt; every other failure throws. */
  private async attempt(
    product: Product,
    url: URL,
    signal?: AbortSignal,
  ): Promise<Json | null> {
    const apiKey = this.apiKey();
    if (signal?.aborted) throw transitUnavailable();
    const use = this.reserveCall(product);
    const timeout = AbortSignal.timeout(
      this.config.get<number>('TRANSIT_TIMEOUT_MS') ?? 3000,
    );
    let response: Response, text: string;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `KakaoAK ${apiKey}`,
          Accept: 'application/json',
        },
        redirect: 'error',
        cache: 'no-store',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      text = await response.text();
    } catch (error) {
      // The caller gave up (client gone or search deadline): nothing to repeat.
      if (signal?.aborted) throw transitUnavailable();
      this.note(product, timeout.aborted ? 'timeout' : 'network', { error });
      return null;
    }
    const { status } = response;
    if (status === 429) use.cooldownUntil = Date.now() + 30000;
    let body: Json | undefined;
    try {
      body = record(JSON.parse(text));
    } catch {
      body = undefined;
    }
    if (body?.code === -10) {
      use.quotaBlocked = true;
      this.note(product, 'quota', { status, body });
      throw quotaExceeded();
    }
    // A refused key, an API that is not enabled for the app or a caller
    // address Kakao does not allow: retrying cannot help.
    if (status === 401 || status === 403) {
      this.note(product, 'refused', { status, body });
      throw new ServiceUnavailableException({
        code: 'TRANSIT_NOT_CONFIGURED',
        message: 'Check the Kakao REST key and API permissions',
      });
    }
    if (status >= 500) {
      this.note(product, 'server-error', { status, body });
      return null;
    }
    if (!response.ok || !body || body.code !== undefined) {
      this.note(
        product,
        status === 429 ? 'rate-limited' : 'unexpected-answer',
        {
          status,
          body,
        },
      );
      throw transitUnavailable();
    }
    return body;
  }
  /** Reads a 200 answer; one that is neither a result nor a known "no route" is traced. */
  private read<T>(product: Product, body: Json, parse: () => T): T {
    try {
      return parse();
    } catch (error) {
      this.note(product, 'unexpected-answer', { status: 200, body });
      throw error;
    }
  }

  async origins(query: string, limit: number): Promise<TravelOrigin[]> {
    const search = async (kind: 'address' | 'keyword') => {
      const url = new URL(
        `https://dapi.kakao.com/v2/local/search/${kind}.json`,
      );
      url.searchParams.set('query', query);
      url.searchParams.set(
        'size',
        String(Math.min(limit, kind === 'keyword' ? 15 : 30)),
      );
      const body = await this.request('search', url);
      return this.read('search', body, () => {
        if (!Array.isArray(body.documents)) throw transitUnavailable();
        return body.documents.map((item: unknown) =>
          originFromDocument(kind, item),
        );
      });
    };
    const [addresses, places] = await Promise.all([
      search('address'),
      search('keyword'),
    ]);
    // Show an address match even when a keyword has many business-name matches.
    const candidates = [
      ...addresses.slice(0, 1),
      ...places,
      ...addresses.slice(1),
    ];
    const unique = new Map<string, TravelOrigin>();
    for (const entry of candidates) {
      if (!unique.has(entry.id)) unique.set(entry.id, entry);
      if (unique.size === limit) break;
    }
    return [...unique.values()];
  }

  async shortestSeconds(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
    mode: TransitMode = 'transit',
  ) {
    if (mode === 'car') return this.car(origin, destination, signal);
    if (mode === 'walk') return this.walk(origin, destination, signal);
    const seconds = await this.transit(origin, destination, signal);
    if (seconds !== null || !walkable(origin, destination)) return seconds;
    // Kakao answers a place a short walk away with no bus/subway route.
    // Ask the walking route then, so the nearest places are not dropped.
    try {
      return await this.walk(origin, destination, signal);
    } catch (error) {
      // The transit answer was complete. A walking lookup that cannot be
      // made must not fail a list that transit alone would have answered:
      // the place stays without a route. A caller that gave up still fails.
      if (signal.aborted) throw error;
      return null;
    }
  }

  private async car(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
  ) {
    const url = new URL('https://apis-navi.kakaomobility.com/v1/directions');
    url.search = new URLSearchParams({
      origin: `${origin.longitude},${origin.latitude}`,
      destination: `${destination.longitude},${destination.latitude}`,
      priority: 'TIME',
      summary: 'true',
    }).toString();
    const body = await this.request('car', url, signal);
    return this.read('car', body, () => {
      if (!Array.isArray(body.routes) || body.routes.length === 0)
        throw transitUnavailable();
      const route = record(body.routes[0]);
      if (!route) throw transitUnavailable();
      // 104: origin and destination are within 5 m of each other.
      if (route.result_code === 104) return 0;
      // No route or no road near an end point; none of these is a failure.
      if (
        [1, 101, 102, 103, 105, 106, 107].includes(route.result_code as number)
      )
        return null;
      if (route.result_code !== 0) throw transitUnavailable();
      return duration(record(route.summary)?.duration);
    });
  }

  private routing(
    product: 'walk' | 'transit',
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
  ) {
    const url = new URL(
      `https://dapi.kakao.com/v2/routing/${product === 'walk' ? 'walk' : 'publictraffic'}`,
    );
    url.search = new URLSearchParams({
      start_x: String(origin.longitude),
      start_y: String(origin.latitude),
      end_x: String(destination.longitude),
      end_y: String(destination.latitude),
      input_coord: 'WGS84',
      output_coord: 'WGS84',
    }).toString();
    return this.request(product, url, signal);
  }

  private async walk(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
  ) {
    const body = await this.routing('walk', origin, destination, signal);
    return this.read('walk', body, () => {
      if (body.status === 'SAME_POINT') return 0;
      if (
        [
          'START_LINK_NOT_FOUND',
          'END_LINK_NOT_FOUND',
          'TOO_FAR_AWAY',
          'ROUTE_RESULT_NOT_FOUND',
        ].includes(body.status as string)
      )
        return null;
      if (body.status !== 'OK') throw transitUnavailable();
      return duration(record(record(body.route)?.properties)?.totalTime);
    });
  }

  private async transit(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
  ) {
    const body = await this.routing('transit', origin, destination, signal);
    return this.read('transit', body, () => {
      if (body.status === 'EQUAL_POINTS') return 0;
      if (
        ['NO_RESULTS', 'STARTNODES_NULL', 'ENDNODES_NULL'].includes(
          body.status as string,
        )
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
        seconds.push(duration(path.totalTime));
      }
      return seconds.length ? Math.min(...seconds) : null;
    });
  }
}

/**
 * Whether the walking route is worth asking: beyond 10 km in a straight line
 * no walk fits the largest (90-minute) filter. Saves a call, never a time.
 */
function walkable(a: Coordinates, b: Coordinates) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h)) <= 10;
}

function duration(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw transitUnavailable();
  return value;
}

function originFromDocument(
  kind: 'address' | 'keyword',
  item: unknown,
): TravelOrigin {
  const row = record(item);
  if (
    !row ||
    typeof row.x !== 'string' ||
    !row.x.trim() ||
    typeof row.y !== 'string' ||
    !row.y.trim()
  ) {
    throw transitUnavailable();
  }
  const point = coordinates({
    longitude: Number(row.x),
    latitude: Number(row.y),
  });
  if (!point) throw transitUnavailable();
  if (kind === 'keyword') {
    const address = row.road_address_name || row.address_name;
    if (
      typeof row.id !== 'string' ||
      !row.id ||
      typeof row.place_name !== 'string' ||
      !row.place_name ||
      typeof address !== 'string' ||
      !address
    )
      throw transitUnavailable();
    return { id: `place:${row.id}`, name: row.place_name, address, ...point };
  }
  const address = record(row.road_address)?.address_name || row.address_name;
  if (typeof address !== 'string' || !address) throw transitUnavailable();
  const id = createHash('sha256')
    .update(JSON.stringify([address, point.longitude, point.latitude]))
    .digest('hex')
    .slice(0, 24);
  return { id: `address:${id}`, name: address, address, ...point };
}
