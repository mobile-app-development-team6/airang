import { Inject, Injectable } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { ThrottlerRequest } from '@nestjs/throttler';
import type { AuthRequest } from '../auth/auth.guard.js';

const TRAVEL_FILTER = [
  'originStationId',
  'originLatitude',
  'originLongitude',
  'travelMode',
  'maxTravelMinutes',
];

/**
 * Limits place list loads that ask the route provider, per signed-in user.
 * One such load costs a provider call for every place, and an address-based
 * limit is shared by everyone behind the same proxy, so the key is the user.
 * Lists without a travel filter are not counted. Runs after AuthGuard.
 */
@Injectable()
export class TravelSearchGuard extends ThrottlerGuard {
  @Inject(ConfigService) private readonly config!: ConfigService;
  protected override async shouldSkip(context: ExecutionContext) {
    const { query } = context.switchToHttp().getRequest<AuthRequest>();
    return !TRAVEL_FILTER.some((name) => query[name] !== undefined);
  }
  protected override async getTracker(request: AuthRequest) {
    return request.principal.user.id;
  }
  // One count for the place list and the family recommendations together.
  protected override generateKey(
    _context: ExecutionContext,
    userId: string,
    name: string,
  ) {
    return `travel-search:${name}:${userId}`;
  }
  protected override handleRequest(request: ThrottlerRequest) {
    return super.handleRequest({
      ...request,
      limit: this.config.get<number>('TRANSIT_USER_SEARCHES_PER_MINUTE') ?? 20,
      ttl: 60000,
      blockDuration: 60000,
    });
  }
}
