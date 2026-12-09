import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ReviewFeedDto } from './feed.dto.js';
import { ReviewFeedService } from './feed.service.js';
@ApiTags('public-reviews')
@Controller('public')
export class ReviewFeedController {
  constructor(
    @Inject(ReviewFeedService) private readonly service: ReviewFeedService,
  ) {}
  @Get('reviews') @Header('Cache-Control', 'no-store') list(
    @Query() q: ReviewFeedDto,
  ) {
    return this.service.list(q);
  }
  @Get('reviews/:id') @Header('Cache-Control', 'no-store') get(
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(id);
  }
  @Get('review-images/:id')
  @ApiProduces('image/webp')
  async image(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const buffer = await this.service.image(id);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(buffer, { type: 'image/webp' });
  }
}
