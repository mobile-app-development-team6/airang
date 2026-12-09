import {
  Body,
  Controller,
  Delete,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import {
  parseCreateShortStory,
  parseDeleteShortStory,
} from './short-story-request.js';
import { ShortStoriesService } from './short-stories.service.js';

/**
 * Three-sentence stories for play records. These routes are not part of the
 * backend's AI contract yet (backend/docs/ai-contract.md): see docs/short-stories.md.
 */
@Controller('short-stories')
export class ShortStoriesController {
  constructor(
    @Inject(ShortStoriesService) private readonly stories: ShortStoriesService,
  ) {}

  @Post()
  @HttpCode(200)
  create(
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.stories.create(parseCreateShortStory(body, idempotencyKey));
  }

  @Delete(':requestKey')
  remove(@Param('requestKey') key: string, @Body() body: unknown) {
    const { familyId, requestKey } = parseDeleteShortStory(key, body);
    this.stories.delete(familyId, requestKey);
    return { requestKey, status: 'deleted' };
  }
}
