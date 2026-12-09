import { StoryWriterError } from './story-writer.js';
import type { StoryPrompt, StoryWriter } from './story-writer.js';

export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com';
// The model OpenAI lists as its lowest in cost and latency. The answer has to
// arrive within STORY_WRITER_TIMEOUT_MS, or the template is shown instead.
export const OPENAI_DEFAULT_MODEL = 'gpt-6-luna';

/** How much the model thinks before it writes. Not every model takes every value. */
export const OPENAI_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
] as const;
export type OpenAiReasoningEffort = (typeof OPENAI_REASONING_EFFORTS)[number];
export const OPENAI_DEFAULT_REASONING_EFFORT: OpenAiReasoningEffort = 'none';

// Three sentences of forty characters need far less. The rest is room for a
// model that reasons first, since reasoning counts against the same limit.
const MAX_OUTPUT_TOKENS = 1000;

const IDENTIFIER = /^[A-Za-z0-9_.]{1,64}$/;

export interface OpenAiUsage {
  inputTokens: number;
  outputTokens: number;
  /** Part of outputTokens. */
  reasoningTokens: number;
}

export interface OpenAiOptions {
  apiKey: string;
  modelId?: string;
  reasoningEffort?: OpenAiReasoningEffort;
  baseUrl?: string;
  /** Replaced in tests. */
  fetchFn?: typeof fetch;
  /** Receives one line per failed request. It never holds the key, the prompt, or the answer. */
  log?: (message: string) => void;
  /** Receives what each answered request was billed for. */
  onUsage?: (usage: OpenAiUsage) => void;
}

/** The identifiers OpenAI puts in the `error` of a refusal, each '' when missing. */
export interface OpenAiFailure {
  type: string;
  code: string;
  /** The request field the error is about, such as `reasoning.effort`. */
  param: string;
}

// The account cannot pay for the request. Asking again cannot help until someone adds credit.
const OUT_OF_CREDIT = new Set([
  'insufficient_quota',
  'credit_balance_exhausted',
  'billing_hard_limit_reached',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'organization_usage_limit_exceeded',
]);

/**
 * Says which of our error codes a failed request becomes. An empty account and
 * a busy one both answer 429, so the identifiers are read first.
 */
export function toWriterError(
  status: number,
  vendor: Partial<OpenAiFailure> = {},
): StoryWriterError {
  if (
    [vendor.code, vendor.type].some(
      (id) => id !== undefined && OUT_OF_CREDIT.has(id),
    )
  ) {
    return new StoryWriterError('QUOTA_EXCEEDED');
  }
  if (status === 401 || status === 403)
    return new StoryWriterError('AUTH_FAILED');
  if (status === 408) return new StoryWriterError('TIMEOUT');
  if (status === 429) return new StoryWriterError('RATE_LIMITED');
  // What is left is the service failing, or a request it will refuse every
  // time: a model that does not exist, a setting the model does not take.
  return new StoryWriterError('UNAVAILABLE');
}

/** Reads the identifiers in `error` without trusting the shape of the answer. */
async function failureOf(response: Response): Promise<OpenAiFailure> {
  let error: Record<string, unknown> = {};
  try {
    const body = (await response.json()) as { error?: unknown } | null;
    if (typeof body?.error === 'object' && body.error !== null) {
      error = body.error as Record<string, unknown>;
    }
  } catch {
    // not JSON
  }
  const id = (value: unknown) =>
    typeof value === 'string' && IDENTIFIER.test(value) ? value : '';
  return { type: id(error.type), code: id(error.code), param: id(error.param) };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/**
 * Writes the three-sentence story with an OpenAI model, through the Responses
 * API. One request per story and no retry: the caller is waiting with a
 * template ready. Every answered request is billed, including one whose text
 * the caller then throws away.
 */
export class OpenAiStoryWriter implements StoryWriter {
  readonly name = 'openai';
  readonly simulated = false;
  readonly model: string;

  private readonly apiKey: string;
  private readonly reasoningEffort: OpenAiReasoningEffort;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly log: (message: string) => void;
  private readonly onUsage: (usage: OpenAiUsage) => void;

  constructor(options: OpenAiOptions) {
    this.apiKey = options.apiKey;
    this.model = options.modelId ?? OPENAI_DEFAULT_MODEL;
    this.reasoningEffort =
      options.reasoningEffort ?? OPENAI_DEFAULT_REASONING_EFFORT;
    this.baseUrl = (options.baseUrl ?? OPENAI_DEFAULT_BASE_URL).replace(
      /\/+$/,
      '',
    );
    this.fetchFn = options.fetchFn ?? fetch;
    this.log = options.log ?? (() => undefined);
    this.onUsage = options.onUsage ?? (() => undefined);
  }

  async write(prompt: StoryPrompt, signal: AbortSignal): Promise<string> {
    let body: unknown;
    try {
      const response = await this.fetchFn(`${this.baseUrl}/v1/responses`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          instructions: prompt.system,
          input: prompt.user,
          max_output_tokens: MAX_OUTPUT_TOKENS,
          reasoning: { effort: this.reasoningEffort },
          // The record is about a child. Without this OpenAI keeps the
          // request and the answer for later retrieval.
          store: false,
        }),
        // The key travels in a header, so it must never follow a redirect to
        // another address.
        redirect: 'error',
        signal,
      });
      if (!response.ok) {
        const vendor = await failureOf(response);
        const failure = toWriterError(response.status, vendor);
        const vendorCode = vendor.code || vendor.type;
        this.log(
          `openai write failed: http ${response.status}` +
            `${vendorCode ? ` ${vendorCode}` : ''}` +
            `${vendor.param ? ` (${vendor.param})` : ''} -> ${failure.code}`,
        );
        throw failure;
      }
      body = await response.json();
    } catch (error) {
      if (error instanceof StoryWriterError) throw error;
      // The request never got a whole answer: the caller gave up, the
      // connection failed, or what came back was not JSON.
      const gaveUp =
        signal.aborted ||
        (error instanceof Error &&
          (error.name === 'AbortError' || error.name === 'TimeoutError'));
      const failure = new StoryWriterError(gaveUp ? 'TIMEOUT' : 'UNAVAILABLE');
      this.log(`openai write failed: no answer -> ${failure.code}`);
      throw failure;
    }
    return this.textOf(body);
  }

  /** Finds the story in a Responses API answer, or says why there is none. */
  private textOf(body: unknown): string {
    const answer = isRecord(body) ? body : {};
    const usage = isRecord(answer.usage) ? answer.usage : {};
    const details = isRecord(usage.output_tokens_details)
      ? usage.output_tokens_details
      : {};
    this.onUsage({
      inputTokens: count(usage.input_tokens),
      outputTokens: count(usage.output_tokens),
      reasoningTokens: count(details.reasoning_tokens),
    });

    const texts: string[] = [];
    let refused = false;
    for (const item of Array.isArray(answer.output) ? answer.output : []) {
      if (!isRecord(item) || item.type !== 'message') continue;
      for (const part of Array.isArray(item.content) ? item.content : []) {
        if (!isRecord(part)) continue;
        if (part.type === 'refusal') refused = true;
        if (part.type === 'output_text' && typeof part.text === 'string') {
          texts.push(part.text);
        }
      }
    }
    const incomplete = isRecord(answer.incomplete_details)
      ? answer.incomplete_details.reason
      : undefined;
    if (refused || incomplete === 'content_filter') {
      this.log('openai write failed: the model declined -> REFUSED');
      throw new StoryWriterError('REFUSED');
    }
    if (answer.status !== 'completed') {
      const status =
        typeof answer.status === 'string' && IDENTIFIER.test(answer.status)
          ? answer.status
          : 'unknown';
      const reason =
        typeof incomplete === 'string' && IDENTIFIER.test(incomplete)
          ? ` (${incomplete})`
          : '';
      // Cut short, most often by the token limit while still reasoning.
      this.log(
        `openai write failed: answer is ${status}${reason} -> UNAVAILABLE`,
      );
      throw new StoryWriterError('UNAVAILABLE');
    }
    const text = texts.join('\n').trim();
    if (!text) {
      this.log('openai write failed: answer has no text -> UNAVAILABLE');
      throw new StoryWriterError('UNAVAILABLE');
    }
    return text;
  }
}
