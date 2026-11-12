import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { ContentService } from '../content/content.service.js';
import { CatalogQueryDto } from '../content/content.dto.js';
import { ActivitiesService } from '../activities/activities.service.js';
import { OutingsService } from './outings.service.js';
import { CreateOutingDto, PlaceRecommendationQueryDto } from './outings.dto.js';
@ApiTags('outings')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class OutingsController {
  constructor(
    @Inject(OutingsService) private readonly service: OutingsService,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(ActivitiesService) private readonly activities: ActivitiesService,
  ) {}
  @Get('places') list(@Query() query: CatalogQueryDto) {
    return this.content.list('place', query);
  }
  @Get('families/:familyId/place-recommendations') recommend(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Query() query: PlaceRecommendationQueryDto,
  ) {
    return this.service.recommend(f, p.user.id, query);
  }
  @Get('places/:id') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.content.get('place', id);
  }
  @Post('families/:familyId/outings') record(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() body: CreateOutingDto,
  ) {
    return this.activities.create(f, p.user.id, {
      kind: 'outing',
      childId: body.childId,
      contentId: body.contentId,
      title: body.title,
      durationSeconds: body.durationSeconds,
      reaction: body.reaction,
      memo: body.memo,
      neighborhood: body.neighborhood,
      happenedAt: body.happenedAt,
      photoMediaIds: body.photoMediaIds,
      idempotencyKey: body.idempotencyKey,
    });
  }
}
