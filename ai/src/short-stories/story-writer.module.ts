import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DisabledStoryWriter } from './disabled-story-writer.js';
import { MockStoryWriter } from './mock-story-writer.js';
import { OpenAiStoryWriter } from './openai-story-writer.js';
import type {
  OpenAiOptions,
  OpenAiReasoningEffort,
} from './openai-story-writer.js';
import { STORY_WRITER } from './story-writer.js';
import type { StoryWriter, StoryWriterName } from './story-writer.js';

/**
 * env.validation.ts has already rejected unknown names, a production mock, and
 * openai without a key.
 */
export function createStoryWriter(
  name: StoryWriterName,
  openAi?: OpenAiOptions,
): StoryWriter {
  if (name === 'mock') return new MockStoryWriter();
  if (name === 'openai') {
    if (!openAi) throw new Error('OpenAI settings are missing');
    return new OpenAiStoryWriter(openAi);
  }
  return new DisabledStoryWriter();
}

@Module({
  providers: [
    {
      provide: STORY_WRITER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const name = config.getOrThrow<StoryWriterName>('STORY_WRITER');
        const logger = new Logger('StoryWriter');
        return createStoryWriter(
          name,
          name === 'openai'
            ? {
                apiKey: config.getOrThrow<string>('OPENAI_API_KEY'),
                modelId: config.getOrThrow<string>('OPENAI_MODEL'),
                reasoningEffort: config.getOrThrow<OpenAiReasoningEffort>(
                  'OPENAI_REASONING_EFFORT',
                ),
                baseUrl: config.getOrThrow<string>('OPENAI_BASE_URL'),
                log: (message) => logger.warn(message),
              }
            : undefined,
        );
      },
    },
  ],
  exports: [STORY_WRITER],
})
export class StoryWriterModule {}
