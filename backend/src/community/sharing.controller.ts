import {
  Body,
  Controller,
  Get,
  Header,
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
import { ReviewDraftDto, PublishReviewDto } from './sharing.dto.js';
import { SharingService } from './sharing.service.js';
@ApiTags('review-sharing')
@ApiBearerAuth()
@UseGuards(AuthGuard, ThrottlerGuard)
@Throttle({ default: { limit: 20, ttl: 60000 } })
@Controller()
export class SharingController {
  constructor(
    @Inject(SharingService) private readonly service: SharingService,
  ) {}
  @Get('families/:familyId/activities/:activityId/review')
  @Header('Cache-Control', 'private, no-store')
  byActivity(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('activityId', ParseUUIDPipe) activityId: string,
  ) {
    return this.service.byActivity(f, p.user.id, activityId);
  }
  @Post('families/:familyId/review-drafts') draft(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() b: ReviewDraftDto,
  ) {
    return this.service.draft(f, p.user.id, b);
  }
  @Post('reviews/:id/publish') @HttpCode(200) publish(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: PublishReviewDto,
  ) {
    return this.service.publish(id, p.user.id, b);
  }
}
