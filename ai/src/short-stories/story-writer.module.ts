import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DisabledStoryWriter } from './disabled-story-writer.js';
import { MockStoryWriter } from './mock-story-writer.js';
import { STORY_WRITER } from './story-writer.js';
import type { StoryWriter, StoryWriterName } from './story-writer.js';

/** env.validation.ts has already rejected unknown names and a production mock. */
export function createStoryWriter(name: StoryWriterName): StoryWriter {
  return name === 'mock' ? new MockStoryWriter() : new DisabledStoryWriter();
}

@Module({
  providers: [
    {
      provide: STORY_WRITER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createStoryWriter(config.getOrThrow<StoryWriterName>('STORY_WRITER')),
    },
  ],
  exports: [STORY_WRITER],
})
export class StoryWriterModule {}
