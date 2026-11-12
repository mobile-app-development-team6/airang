import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { CommunityAdminGuard } from './admin.guard.js';
import { MyReviewsDto } from './interactions.dto.js';
import { ReviewModerationService } from './moderation.service.js';
import {
  ReportReviewDto,
  ModerationDto,
  ReportQueryDto,
  ReportResolutionDto,
} from './moderation.dto.js';
@ApiTags('review-reports')
@ApiBearerAuth()
@UseGuards(AuthGuard, ThrottlerGuard)
@Throttle({ default: { limit: 10, ttl: 60000 } })
@Controller()
export class ReviewReportController {
  constructor(
    @Inject(ReviewModerationService)
    private readonly service: ReviewModerationService,
  ) {}
  @Post('reviews/:id/reports') report(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: ReportReviewDto,
  ) {
    return this.service.report(id, p.user.id, b);
  }
}
@ApiTags('review-moderation')
@ApiBearerAuth()
@UseGuards(AuthGuard, CommunityAdminGuard)
@Controller('admin')
export class ReviewModerationController {
  constructor(
    @Inject(ReviewModerationService)
    private readonly service: ReviewModerationService,
  ) {}
  @Get('reviews/:id/moderation-events') history(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: MyReviewsDto,
  ) {
    return this.service.history(id, p.user.id, q);
  }
  @Get('reports') list(
    @CurrentPrincipal() p: Principal,
    @Query() q: ReportQueryDto,
  ) {
    return this.service.list(p.user.id, q);
  }
  @Patch('reviews/:id/moderation') moderate(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: ModerationDto,
  ) {
    return this.service.moderate(id, p.user.id, b);
  }
  @Patch('reports/:id') resolve(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: ReportResolutionDto,
  ) {
    return this.service.resolve(id, p.user.id, b);
  }
}
