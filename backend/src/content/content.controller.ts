import {
  Controller,
  Get,
  Inject,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ContentService } from './content.service.js';
import { CatalogPath, CatalogQueryDto } from './content.dto.js';
const kinds: Record<CatalogPath, string> = {
  plays: 'play',
  stories: 'story',
  places: 'place',
};
@ApiTags('content')
@Controller('content')
export class ContentController {
  constructor(
    @Inject(ContentService) private readonly service: ContentService,
  ) {}
  @Get(':kind') list(
    @Param('kind', new ParseEnumPipe(CatalogPath)) kind: CatalogPath,
    @Query() query: CatalogQueryDto,
  ) {
    return this.service.list(kinds[kind], query);
  }
  @Get(':kind/:id') get(
    @Param('kind', new ParseEnumPipe(CatalogPath)) kind: CatalogPath,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(kinds[kind], id);
  }
}
