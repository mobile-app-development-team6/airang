import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContentService } from '../content/content.service.js';
import type { CatalogQueryDto } from '../content/content.dto.js';
import {
  coordinates,
  STATION_ID_PATTERN,
  TRANSIT_PROVIDER,
} from './transit.types.js';
import type {
  Coordinates,
  TransitProvider,
  TransitQuery,
} from './transit.types.js';
import { transitUnavailable } from './http-transit.provider.js';

type Place = {
  id: string;
  details?: { location?: unknown };
  [key: string]: unknown;
};
type Query = CatalogQueryDto & TransitQuery & { district?: string };
type Waiter = {
  resolve: () => void;
  reject: (reason: unknown) => void;
  signal: AbortSignal;
  abort: () => void;
};

@Injectable()
export class TransitService {
  private active = 0;
  private readonly waiting: Waiter[] = [];
  constructor(
    @Inject(TRANSIT_PROVIDER) private readonly provider: TransitProvider,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}
  async search(query: string, limit: number) {
    return { items: await this.provider.search(query, limit) };
  }
  async station(id: string) {
    if (!STATION_ID_PATTERN.test(id))
      throw new BadRequestException({
        code: 'INVALID_STATION_ID',
        message: 'Select an ID returned by station search',
      });
    const station = await this.provider.station(id);
    if (!station)
      throw new NotFoundException({
        code: 'STATION_NOT_FOUND',
        message: 'Station not found',
      });
    return station;
  }
  /** One concurrency bound across all requests, with bounded, cancellable waiting. */
  private async acquire(signal: AbortSignal) {
    if (signal.aborted) throw transitUnavailable();
    if (this.active < 4) this.active++;
    else {
      if (this.waiting.length >= 64)
        throw new ServiceUnavailableException({
          code: 'TRANSIT_BUSY',
          message: 'Transit requests are busy; retry later',
        });
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          resolve,
          reject,
          signal,
          abort: () => {
            const i = this.waiting.indexOf(waiter);
            if (i >= 0) this.waiting.splice(i, 1);
            reject(transitUnavailable());
          },
        };
        signal.addEventListener('abort', waiter.abort, { once: true });
        this.waiting.push(waiter);
      });
    }
    return () => {
      const next = this.waiting.shift();
      if (next) {
        next.signal.removeEventListener('abort', next.abort);
        next.resolve();
      } else this.active--;
    };
  }
  private async route(
    origin: Coordinates,
    place: Place,
    signal: AbortSignal,
    routes: Map<string, Promise<number | null>>,
  ) {
    const point = coordinates(place.details?.location);
    if (!point) return null;
    const key = JSON.stringify([point.longitude, point.latitude]);
    const existing = routes.get(key);
    if (existing) return existing;
    // Only coalesce duplicate coordinates in this user's current query.
    // No result survives this operation or is shared with another request.
    const pending = (async () => {
      const release = await this.acquire(signal);
      try {
        if (signal.aborted) throw transitUnavailable();
        const seconds = await this.provider.shortestSeconds(
          origin,
          point,
          signal,
        );
        if (seconds !== null && (!Number.isSafeInteger(seconds) || seconds < 0))
          throw transitUnavailable();
        return seconds;
      } finally {
        release();
      }
    })();
    routes.set(key, pending);
    return pending;
  }
  async places(query: Query) {
    if (
      query.originStationId === undefined &&
      query.maxTravelMinutes === undefined
    ) {
      const result = await this.content.list('place', query);
      return {
        ...result,
        items: result.items.map((item: Place) => ({
          ...item,
          estimatedTravelMinutes: null,
        })),
      };
    }
    this.provider.ensureRouting();
    const origin = await this.station(query.originStationId!);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      this.config.get<number>('TRANSIT_SEARCH_TIMEOUT_MS') ?? 15000,
    );
    const signal = controller.signal;
    const matches: (Place & { estimatedTravelMinutes: number })[] = [];
    const routes = new Map<string, Promise<number | null>>();
    let cursor: string | null | undefined = query.cursor;
    try {
      // Catalog chunks are internal scans, not response pages. Keep scanning past
      // rejected places to fill limit+1 *eligible* items, including across chunks.
      do {
        if (signal.aborted) throw transitUnavailable();
        const page = await this.content.list('place', {
          cursor: cursor ?? undefined,
          limit: Math.min(100, Math.max(4, query.limit + 1 - matches.length)),
          district: query.district,
          neighborhood: query.neighborhood,
          ageMonths: query.ageMonths,
          maxDurationMinutes: query.maxDurationMinutes,
        });
        const rows = page.items as Place[];
        const seconds: (number | null)[] = Array.from(
          { length: rows.length },
          () => null,
        );
        let index = 0;
        await Promise.all(
          Array.from({ length: Math.min(4, rows.length) }, async () => {
            while (index < rows.length) {
              if (signal.aborted) throw transitUnavailable();
              const at = index++;
              seconds[at] = await this.route(origin, rows[at]!, signal, routes);
            }
          }),
        );
        if (signal.aborted) throw transitUnavailable();
        for (const [i, item] of rows.entries()) {
          const duration = seconds[i];
          if (
            duration !== null &&
            duration !== undefined &&
            duration <= query.maxTravelMinutes! * 60
          )
            matches.push({
              ...item,
              estimatedTravelMinutes: Math.ceil(duration / 60),
            });
        }
        cursor = page.nextCursor as string | null;
      } while (cursor && matches.length <= query.limit);
      const items = matches.slice(0, query.limit);
      return {
        items,
        nextCursor: matches.length > query.limit ? items.at(-1)!.id : null,
      };
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      clearTimeout(timeout);
      routes.clear();
    }
  }
}
