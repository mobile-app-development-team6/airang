import { Module } from '@nestjs/common';
import { ShortStoriesController } from './short-stories.controller.js';
import { ShortStoriesService } from './short-stories.service.js';
import { StoryWriterModule } from './story-writer.module.js';

@Module({
  imports: [StoryWriterModule],
  controllers: [ShortStoriesController],
  providers: [ShortStoriesService],
})
export class ShortStoriesModule {}
