import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { assertId } from '../voices/voice-request.js';
import { parseCreateStoryJob } from './story-job-request.js';
import { StoryJobsService } from './story-jobs.service.js';

/** The story job routes of the AI service HTTP v1 contract (backend/docs/ai-contract.md). */
@Controller('story-jobs')
export class StoryJobsController {
  constructor(
    @Inject(StoryJobsService) private readonly jobs: StoryJobsService,
  ) {}

  @Post()
  @HttpCode(200)
  create(
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.jobs.create(parseCreateStoryJob(body, idempotencyKey));
  }

  @Get(':jobId')
  get(@Param('jobId') jobId: string) {
    assertId(jobId, 'jobId');
    return this.jobs.get(jobId);
  }
}
