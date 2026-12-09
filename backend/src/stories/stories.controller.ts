import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { ContentService } from '../content/content.service.js';
import { CatalogQueryDto } from '../content/content.dto.js';
import { StoriesService } from './stories.service.js';
import { UpdateCastingDto } from './stories.dto.js';
@ApiTags('stories')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class StoriesController {
  constructor(
    @Inject(StoriesService) private readonly service: StoriesService,
    @Inject(ContentService) private readonly content: ContentService,
  ) {}
  @Get('stories') list(@Query() query: CatalogQueryDto) {
    return this.content.list('story', query);
  }
  @Get('stories/:id') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }
  @Get('families/:familyId/stories/:storyId/casting') casting(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('storyId', ParseUUIDPipe) s: string,
  ) {
    return this.service.casting(f, s, p.user.id);
  }
  @Put('families/:familyId/stories/:storyId/casting') update(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('storyId', ParseUUIDPipe) s: string,
    @Body() body: UpdateCastingDto,
  ) {
    return this.service.updateCasting(f, s, p.user.id, body);
  }
}
