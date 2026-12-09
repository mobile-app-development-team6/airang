import { setTimeout as delay } from 'node:timers/promises';

export interface RetryOptions {
  /** How many times to try again after the first failure. */
  retries: number;
  /** Wait before the first retry. Each later wait is twice the one before. */
  baseDelayMs: number;
  isRetryable: (error: unknown) => boolean;
  /**
   * A wait the failure itself asks for, such as a Retry-After header. The
   * longer of this and the doubling wait is used.
   */
  delayOf?: (error: unknown) => number | undefined;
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
      await sleep(
        Math.max(
          options.baseDelayMs * 2 ** attempt,
          options.delayOf?.(error) ?? 0,
        ),
      );
    }
  }
}
