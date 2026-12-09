import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/database.js';
import { buildPrompt } from './prompt.js';
import { ShortStoryRepository } from './short-story.repository.js';
import type {
  ShortStoryRecord,
  StorySource,
} from './short-story.repository.js';
import type { CreateShortStoryRequest } from './short-story-request.js';
import { nameInStory, titleInStory } from './story-facts.js';
import type { StoryFacts } from './story-facts.js';
import { readStory } from './story-output.js';
import { STORY_WRITER, StoryWriterError } from './story-writer.js';
import type { StoryPrompt, StoryWriter } from './story-writer.js';
import { templateStory } from './templates.js';

/** Why the template was used instead of the writer's answer. */
export type TemplateReason =
  'WRITER_DISABLED' | 'TIMEOUT' | 'WRITER_FAILED' | 'INVALID_OUTPUT';

export interface ShortStoryView {
  sentences: string[];
  source: StorySource;
  /** Only for `llm`. */
  model?: string;
  /** Only for `template`. */
  templateId?: string;
  reason?: TemplateReason;
}

interface Running {
  fingerprint: string;
  promise: Promise<ShortStoryView>;
  /** Set when the story is deleted while it is still being written. */
  discard: boolean;
}

/**
 * Stands in for the child's name in the stored text, so that the database
 * holds no names. The request gives the name again whenever the story is read.
 */
export const NAME_SLOT = '{name}';

const reused = () =>
  new ConflictException({
    code: 'IDEMPOTENCY_KEY_REUSED',
    message: 'This idempotency key was used for a different request',
  });

@Injectable()
export class ShortStoriesService {
  private readonly logger = new Logger(ShortStoriesService.name);
  private readonly stories: ShortStoryRepository;
  private readonly timeoutMs: number;
  private readonly running = new Map<string, Running>();

  constructor(
    @Inject(DATABASE) db: Database,
    @Inject(STORY_WRITER) private readonly writer: StoryWriter,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.stories = new ShortStoryRepository(db);
    this.timeoutMs = config.getOrThrow<number>('STORY_WRITER_TIMEOUT_MS');
  }

  /**
   * Always answers with a story. The writer is asked once per record; a
   * repeated request gets the stored story, whichever source it came from.
   */
  async create(request: CreateShortStoryRequest): Promise<ShortStoryView> {
    const { familyId, idempotencyKey, fingerprint, facts } = request;
    const stored = this.stories.find(familyId, idempotencyKey);
    if (stored) {
      if (stored.fingerprint !== fingerprint) throw reused();
      return this.toView(stored, facts.childName);
    }

    const key = `${familyId}\n${idempotencyKey}`;
    const running = this.running.get(key);
    if (running) {
      if (running.fingerprint !== fingerprint) throw reused();
      return running.promise;
    }

    const entry: Running = {
      fingerprint,
      discard: false,
      promise: this.write(facts)
        .then((view) => {
          if (!entry.discard) this.store(request, view);
          return view;
        })
        .finally(() => this.running.delete(key)),
    };
    this.running.set(key, entry);
    return entry.promise;
  }

  /** Forgets the story of one record. Deleting what is not there is not an error. */
  delete(familyId: string, requestKey: string): void {
    const running = this.running.get(`${familyId}\n${requestKey}`);
    if (running) running.discard = true;
    this.stories.delete(familyId, requestKey);
  }

  private async write(facts: StoryFacts): Promise<ShortStoryView> {
    const startedAt = Date.now();
    const elapsed = () => `${Date.now() - startedAt}ms`;
    const fallBack = (reason: TemplateReason, detail = ''): ShortStoryView => {
      const { templateId, sentences } = templateStory(facts);
      // Counts and codes only: no name, title, or memo reaches the log.
      this.logger.log(
        `short story: template ${templateId} (${reason}${detail}) in ${elapsed()}`,
      );
      return { sentences, source: 'template', templateId, reason };
    };

    if (this.writer.name === 'disabled') return fallBack('WRITER_DISABLED');

    let raw: string;
    try {
      raw = await this.ask(buildPrompt(facts));
    } catch (error) {
      const code = error instanceof StoryWriterError ? error.code : 'UNKNOWN';
      return code === 'TIMEOUT'
        ? fallBack('TIMEOUT')
        : fallBack('WRITER_FAILED', `: ${code}`);
    }

    const reading = readStory(raw, {
      name: nameInStory(facts.childName),
      title: titleInStory(facts.playTitle),
    });
    if (!reading.ok) return fallBack('INVALID_OUTPUT', `: ${reading.problem}`);

    this.logger.log(`short story: llm ${this.writer.model} in ${elapsed()}`);
    return {
      sentences: reading.sentences,
      source: 'llm',
      model: this.writer.model,
    };
  }

  /** One call, no retry: the screen is waiting, and the template is ready. */
  private async ask(prompt: StoryPrompt): Promise<string> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const tooLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new StoryWriterError('TIMEOUT'));
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([
        this.writer.write(prompt, controller.signal),
        tooLate,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private store(request: CreateShortStoryRequest, view: ShortStoryView): void {
    const name = request.facts.childName;
    this.stories.save({
      familyId: request.familyId,
      requestKey: request.idempotencyKey,
      fingerprint: request.fingerprint,
      sentences: view.sentences.map((s) => s.replaceAll(name, NAME_SLOT)),
      source: view.source,
      model: view.model ?? null,
      templateId: view.templateId ?? null,
      reason: view.reason ?? null,
    });
  }

  private toView(story: ShortStoryRecord, childName: string): ShortStoryView {
    const sentences = story.sentences.map((s) =>
      s.replaceAll(NAME_SLOT, childName),
    );
    return story.source === 'llm'
      ? { sentences, source: 'llm', model: story.model ?? undefined }
      : {
          sentences,
          source: 'template',
          templateId: story.templateId ?? undefined,
          reason: (story.reason as TemplateReason | null) ?? undefined,
        };
  }
}
