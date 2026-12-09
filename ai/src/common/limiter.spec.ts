import { createLimiter } from './limiter.js';

/** A task that finishes only when the test says so. */
function deferred() {
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { done, finish };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('createLimiter', () => {
  it('returns the result of the task', async () => {
    const limit = createLimiter(2);
    expect(await limit(async () => 'done')).toBe('done');
  });

  it('never runs more than the limit at once', async () => {
    const limit = createLimiter(3);
    let active = 0;
    let peak = 0;
    const gates = Array.from({ length: 10 }, deferred);
    const all = gates.map((gate) =>
      limit(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await gate.done;
        active -= 1;
      }),
    );
    await tick();
    expect(active).toBe(3);
    for (const gate of gates) {
      gate.finish();
      await tick();
    }
    await Promise.all(all);
    expect(peak).toBe(3);
    expect(active).toBe(0);
  });

  it('starts waiting tasks in the order they were submitted', async () => {
    const limit = createLimiter(1);
    const started: number[] = [];
    const gates = Array.from({ length: 4 }, deferred);
    const all = gates.map((gate, index) =>
      limit(async () => {
        started.push(index);
        await gate.done;
      }),
    );
    for (const gate of gates) {
      await tick();
      gate.finish();
    }
    await Promise.all(all);
    expect(started).toEqual([0, 1, 2, 3]);
  });

  it('frees the slot when a task fails', async () => {
    const limit = createLimiter(1);
    await expect(
      limit(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await limit(async () => 'next')).toBe('next');
  });

  it('does not let a newcomer jump past a waiting task', async () => {
    const limit = createLimiter(1);
    const order: string[] = [];
    const first = deferred();
    const running = limit(async () => {
      await first.done;
      order.push('first');
    });
    const waiting = limit(async () => {
      order.push('waiting');
    });
    first.finish();
    // Submitted in the same instant the slot is handed over.
    const newcomer = limit(async () => {
      order.push('newcomer');
    });
    await Promise.all([running, waiting, newcomer]);
    expect(order).toEqual(['first', 'waiting', 'newcomer']);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects a limit of %s', (value) => {
    expect(() => createLimiter(value)).toThrow('positive integer');
  });
});
