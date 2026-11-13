import { setTimeout as delay } from 'node:timers/promises';

export interface RetryOptions {
  /** How many times to try again after the first failure. */
  retries: number;
  /** Wait before the first retry. Each later wait is twice the one before. */
  baseDelayMs: number;
  isRetryable: (error: unknown) => boolean;
  /** Replaced in tests so they do not wait. */
  sleep?: (ms: number) => Promise<unknown>;
}

/** Calls `task` until it succeeds, fails for good, or runs out of retries. */
export async function withRetry<T>(
  task: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const sleep = options.sleep ?? ((ms: number) => delay(ms));
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= options.retries || !options.isRetryable(error)) {
        throw error;
      }
      await sleep(options.baseDelayMs * 2 ** attempt);
    }
  }
}
