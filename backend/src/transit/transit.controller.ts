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
import { StationSearchDto } from './transit.dto.js';
import { TransitService } from './transit.service.js';
@ApiTags('transit')
@ApiBearerAuth()
@UseGuards(AuthGuard, ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller('transit/stations')
export class TransitController {
  constructor(
    @Inject(TransitService) private readonly service: TransitService,
  ) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  search(@Query() q: StationSearchDto) {
    return this.service.search(q.query, q.limit);
  }
  @Get(':stationId')
  @Header('Cache-Control', 'private, no-store')
  station(@Param('stationId') id: string) {
    return this.service.station(id);
  }
}
