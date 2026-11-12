import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { ReportsService } from './reports.service.js';
import { WeeklyReportQueryDto } from './reports.dto.js';
@ApiTags('reports')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('families/:familyId')
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly service: ReportsService,
  ) {}
  @Get('dashboard') dashboard(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
  ) {
    return this.service.dashboard(f, p.user.id);
  }
  @Get('weekly-report') report(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Query() query: WeeklyReportQueryDto,
  ) {
    return this.service.weekly(f, p.user.id, query.weekOf);
  }
}
