import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { ContentService } from '../content/content.service.js';
import { PlayService } from './play.service.js';
import { RecommendPlayDto } from './play.dto.js';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
@ApiTags('play')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class PlayController {
  constructor(
    @Inject(PlayService) private readonly service: PlayService,
    @Inject(ContentService) private readonly content: ContentService,
  ) {}
  @Post('families/:familyId/play-recommendations')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  recommend(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() body: RecommendPlayDto,
  ) {
    return this.service.recommend(f, p.user.id, body);
  }
  @Get('families/:familyId/play-recommendations/:id') get(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(f, id, p.user.id);
  }
  @Get('plays/:id') detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.content.get('play', id);
  }
}
