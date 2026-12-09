import { afterEach, describe, expect, it, vi } from 'vitest';
import { within } from './within.js';

describe('within', () => {
  afterEach(() => vi.useRealTimers());

  it('returns as soon as the work is done and leaves no timer behind', async () => {
    vi.useFakeTimers();
    await within(Promise.resolve('done'), 10000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops waiting after the given time while the work carries on', async () => {
    vi.useFakeTimers();
    let finished = false;
    const work = new Promise<void>((resolve) =>
      setTimeout(() => {
        finished = true;
        resolve();
      }, 60000),
    );
    const waiting = within(work, 10000);
    await vi.advanceTimersByTimeAsync(10000);
    await waiting;
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(50000);
    expect(finished).toBe(true);
  });

  it('does not throw when the work fails, before or after the wait', async () => {
    await expect(
      within(Promise.reject(new Error('storage down')), 1000),
    ).resolves.toBeUndefined();
    vi.useFakeTimers();
    const late = new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error('late failure')), 5000),
    );
    const waiting = within(late, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await waiting;
    await vi.advanceTimersByTimeAsync(5000);
  });
});
