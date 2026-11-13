import { StoryWriterError } from './story-writer.js';
import type { StoryWriter } from './story-writer.js';

/** Used when no model is configured. The service answers with templates and never calls it. */
export class DisabledStoryWriter implements StoryWriter {
  readonly name = 'disabled';
  readonly simulated = false;
  readonly model = 'none';

  write(): Promise<string> {
    return Promise.reject(new StoryWriterError('UNAVAILABLE'));
  }
}
