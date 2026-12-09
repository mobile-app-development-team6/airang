import { withRetry } from './retry.js';

class Temporary extends Error {}

function harness(failures: Error[]) {
  const waits: number[] = [];
  let calls = 0;
  const task = async () => {
    calls += 1;
    const failure = failures.shift();
    if (failure) throw failure;
    return 'ok';
  };
  const run = (retries = 3, baseDelayMs = 1000) =>
    withRetry(task, {
      retries,
      baseDelayMs,
      isRetryable: (error) => error instanceof Temporary,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
  return { run, waits, calls: () => calls };
}

describe('withRetry', () => {
  it('returns at once when the first try succeeds', async () => {
    const { run, waits, calls } = harness([]);
    expect(await run()).toBe('ok');
    expect(calls()).toBe(1);
    expect(waits).toEqual([]);
  });

  it('waits 1s, 2s, 4s between tries', async () => {
    const { run, waits, calls } = harness([
      new Temporary(),
      new Temporary(),
      new Temporary(),
    ]);
    expect(await run()).toBe('ok');
    expect(calls()).toBe(4);
    expect(waits).toEqual([1000, 2000, 4000]);
  });

  it('gives up after the allowed retries and passes the last error on', async () => {
    const last = new Temporary('last');
    const { run, waits, calls } = harness([
      new Temporary(),
      new Temporary(),
      new Temporary(),
      last,
    ]);
    await expect(run()).rejects.toBe(last);
    expect(calls()).toBe(4);
    expect(waits).toEqual([1000, 2000, 4000]);
  });

  it('does not retry an error that cannot succeed', async () => {
    const fatal = new Error('fatal');
    const { run, waits, calls } = harness([fatal]);
    await expect(run()).rejects.toBe(fatal);
    expect(calls()).toBe(1);
    expect(waits).toEqual([]);
  });

  it('stops retrying when a later error cannot succeed', async () => {
    const { run, calls } = harness([new Temporary(), new Error('fatal')]);
    await expect(run()).rejects.toThrow('fatal');
    expect(calls()).toBe(2);
  });

  it('does not retry when retries is 0', async () => {
    const { run, calls } = harness([new Temporary()]);
    await expect(run(0)).rejects.toBeInstanceOf(Temporary);
    expect(calls()).toBe(1);
  });

  it('really waits when no sleep is given', async () => {
    let calls = 0;
    const started = Date.now();
    await withRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw new Temporary();
      },
      { retries: 1, baseDelayMs: 30, isRetryable: () => true },
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });
});

describe('withRetry and a wait the failure asks for', () => {
  class AskedToWait extends Error {
    constructor(readonly waitMs: number) {
      super('wait');
    }
  }

  function run(failures: Error[], baseDelayMs: number) {
    const waits: number[] = [];
    const task = async () => {
      const failure = failures.shift();
      if (failure) throw failure;
      return 'ok';
    };
    return withRetry(task, {
      retries: 3,
      baseDelayMs,
      isRetryable: () => true,
      delayOf: (error) =>
        error instanceof AskedToWait ? error.waitMs : undefined,
      sleep: async (ms) => {
        waits.push(ms);
      },
    }).then(() => waits);
  }

  it('waits longer than its own pause when asked to', async () => {
    expect(await run([new AskedToWait(5000)], 1000)).toEqual([5000]);
  });

  it('keeps its own pause when that is the longer one', async () => {
    expect(
      await run([new AskedToWait(500), new AskedToWait(500)], 1000),
    ).toEqual([1000, 2000]);
  });

  it('keeps its own pause when the failure asks for nothing', async () => {
    expect(await run([new Error('plain')], 1000)).toEqual([1000]);
  });
});
