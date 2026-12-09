import {
  Body,
  Controller,
  Get,
  Put,
  Delete,
  HttpCode,
  Header,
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
import { ActivitiesService } from '../activities/activities.service.js';
import { OutingsService } from './outings.service.js';
import {
  CreateOutingDto,
  PlaceRecommendationQueryDto,
  FamilyFavoritesQueryDto,
  PlaceQueryDto,
} from './outings.dto.js';
import { FamilyFavoritesService } from './favorites.service.js';
import { TravelSearchGuard } from './travel-search.guard.js';
@ApiTags('outings')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class OutingsController {
  constructor(
    @Inject(FamilyFavoritesService)
    private readonly favorites: FamilyFavoritesService,
    @Inject(OutingsService) private readonly service: OutingsService,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(ActivitiesService) private readonly activities: ActivitiesService,
  ) {}
  @Get('families/:familyId/favorite-places') favoritePlaces(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Query() q: FamilyFavoritesQueryDto,
  ) {
    return this.favorites.list(f, p.user.id, q);
  }
  @Put('families/:familyId/favorite-places/:id') @HttpCode(204) savePlace(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.favorites.change(f, p.user.id, id, true);
  }
  @Get('families/:familyId/favorite-places/:id')
  @Header('Cache-Control', 'private, no-store')
  favoriteStatus(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.favorites.status(f, p.user.id, id);
  }
  @Delete('families/:familyId/favorite-places/:id') @HttpCode(204) unsavePlace(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.favorites.change(f, p.user.id, id, false);
  }
  @Get('places/areas') areas() {
    return this.service.areas();
  }
  @Get('places')
  @UseGuards(TravelSearchGuard)
  @Header('Cache-Control', 'private, no-store')
  list(@Query() query: PlaceQueryDto) {
    return this.service.list(query);
  }
  @Get('families/:familyId/place-recommendations')
  @UseGuards(TravelSearchGuard)
  @Header('Cache-Control', 'private, no-store')
  recommend(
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
      additionalChildIds: body.additionalChildIds,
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
