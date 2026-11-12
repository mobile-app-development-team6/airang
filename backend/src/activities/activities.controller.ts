import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { ActivitiesService } from './activities.service.js';
import {
  ActivityQueryDto,
  CreateActivityDto,
  UpdateActivityDto,
} from './activities.dto.js';
@ApiTags('activities')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('families/:familyId/activities')
export class ActivitiesController {
  constructor(
    @Inject(ActivitiesService) private readonly service: ActivitiesService,
  ) {}
  @Post() create(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() body: CreateActivityDto,
  ) {
    return this.service.create(f, p.user.id, body);
  }
  @Get() list(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Query() query: ActivityQueryDto,
  ) {
    return this.service.list(f, p.user.id, query);
  }
  @Get(':id') get(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(f, id, p.user.id);
  }
  @Patch(':id') update(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateActivityDto,
  ) {
    return this.service.update(f, id, p.user.id, body);
  }
  @Delete(':id')
  @HttpCode(204)
  @ApiQuery({ name: 'version', type: Number, required: true })
  remove(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('version', ParseIntPipe) version: number,
  ) {
    return this.service.remove(f, id, p.user.id, version);
  }
}
