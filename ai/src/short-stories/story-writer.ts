export const STORY_WRITER = Symbol('STORY_WRITER');

export type StoryWriterName = 'disabled' | 'mock' | 'openai';

export interface StoryPrompt {
  /** The rules of the task. */
  system: string;
  /** The facts of one play record. */
  user: string;
}

/**
 * The one place a language model is called. To use a real model, add an
 * implementation of this interface: nothing else needs to know which one it is.
 */
export interface StoryWriter {
  readonly name: StoryWriterName;
  /** True when the text does not come from a real model. */
  readonly simulated: boolean;
  readonly model: string;
  /**
   * Returns the model's answer as plain text. The caller checks and cleans it.
   * Must stop work when the signal aborts.
   */
  write(prompt: StoryPrompt, signal: AbortSignal): Promise<string>;
}

export type StoryWriterErrorCode =
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  // The account behind the key cannot pay for the request.
  | 'QUOTA_EXCEEDED'
  | 'AUTH_FAILED'
  | 'REFUSED';

/** The message is the code alone, so that no model answer or key can leak through it. */
export class StoryWriterError extends Error {
  constructor(readonly code: StoryWriterErrorCode) {
    super(code);
    this.name = 'StoryWriterError';
  }
}
