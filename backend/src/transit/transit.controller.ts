import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard } from '../auth/auth.guard.js';
import { TRANSIT_PROVIDER } from './transit.types.js';
import type { TransitProvider } from './transit.types.js';
import { StationSearchDto } from './transit.dto.js';
import { TransitService } from './transit.service.js';
@ApiTags('transit')
@ApiBearerAuth()
@UseGuards(AuthGuard, ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller('transit')
export class TransitController {
  constructor(
    @Inject(TransitService) private readonly service: TransitService,
    @Inject(TRANSIT_PROVIDER) private readonly provider: TransitProvider,
  ) {}
  @Get('origins')
  @Header('Cache-Control', 'private, no-store')
  async origins(@Query() q: StationSearchDto) {
    return { items: await this.provider.origins(q.query, q.limit) };
  }
  @Get('stations')
  @Header('Cache-Control', 'private, no-store')
  search(@Query() q: StationSearchDto) {
    return this.service.search(q.query, q.limit);
  }
  @Get('stations/:stationId')
  @Header('Cache-Control', 'private, no-store')
  station(@Param('stationId') id: string) {
    return this.service.station(id);
  }
}
