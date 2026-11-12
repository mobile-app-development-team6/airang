import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { StoryJobRequestDto } from './story-jobs.dto.js';
import { StoryJobsService } from './story-jobs.service.js';
@ApiTags('story-jobs')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class StoryJobsController {
  constructor(
    @Inject(StoryJobsService) private readonly service: StoryJobsService,
  ) {}
  @Post('families/:familyId/stories/:storyId/jobs')
  @HttpCode(202)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  create(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('storyId', ParseUUIDPipe) s: string,
    @Body() b: StoryJobRequestDto,
  ) {
    return this.service.create(f, s, p.user.id, b.idempotencyKey);
  }
  @Get('story-jobs/:id')
  get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(id, p.user.id);
  }
  @Post('story-jobs/:id/retry')
  @HttpCode(202)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  retry(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: StoryJobRequestDto,
  ) {
    return this.service.retry(id, p.user.id, b.idempotencyKey);
  }
}
