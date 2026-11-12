import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import {
  ReadingSessionDto,
  ReadingProgressDto,
  ReadingCompletionDto,
  StoryRecordingDto,
} from './story-playback.dto.js';
import { StoryPlaybackService } from './story-playback.service.js';
@ApiTags('story-playback')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class StoryPlaybackController {
  constructor(
    @Inject(StoryPlaybackService)
    private readonly service: StoryPlaybackService,
  ) {}
  @Post('families/:familyId/stories/:storyId/reading-sessions')
  start(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('storyId', ParseUUIDPipe) s: string,
    @Body() b: ReadingSessionDto,
  ) {
    return this.service.start(f, s, p.user.id, b);
  }
  @Get('reading-sessions/:id') get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(id, p.user.id);
  }
  @Put('reading-sessions/:id/progress') progress(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: ReadingProgressDto,
  ) {
    return this.service.progress(id, p.user.id, b);
  }
  @Post('reading-sessions/:id/completions') @HttpCode(200) complete(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: ReadingCompletionDto,
  ) {
    return this.service.complete(id, p.user.id, b);
  }
  @Post('families/:familyId/stories/:storyId/recordings') recording(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('storyId', ParseUUIDPipe) s: string,
    @Body() b: StoryRecordingDto,
  ) {
    return this.service.recording(f, s, p.user.id, b);
  }
  @Get('families/:familyId/stories/:storyId/recordings') recordings(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('storyId', ParseUUIDPipe) s: string,
  ) {
    return this.service.recordings(f, s, p.user.id);
  }
  @Delete('story-recordings/:id') @HttpCode(204) remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeRecording(id, p.user.id);
  }
}
