import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { KeepAwake, KeepAwakeService, healthAddress } from './keep-awake.js';

const ADDRESS = 'https://airang-ai.example/v1/health';
const MINUTE = 60_000;

function answering(status = 200) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response('{"status":"ok"}', { status })),
  );
}

describe('healthAddress', () => {
  it.each([
    ['https://airang-ai.example/v1', ADDRESS],
    ['https://airang-ai.example/v1/', ADDRESS],
    ['https://airang-ai.example/v1///', ADDRESS],
  ])('puts /health after %s', (base, expected) => {
    expect(healthAddress(base)).toBe(expected);
  });
});

describe('KeepAwake', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing when it is off', async () => {
    const fetchFn = answering();
    const keepAwake = new KeepAwake({ address: ADDRESS, minutes: 0, fetchFn });

    expect(keepAwake.start()).toBe(false);
    expect(keepAwake.running).toBe(false);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('asks the address once every interval', async () => {
    const fetchFn = answering();
    const keepAwake = new KeepAwake({ address: ADDRESS, minutes: 10, fetchFn });

    expect(keepAwake.start()).toBe(true);
    expect(keepAwake.running).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);
    expect(fetchFn).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toBe(ADDRESS);

    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    keepAwake.stop();
  });

  it('does not run twice when started twice', async () => {
    const fetchFn = answering();
    const keepAwake = new KeepAwake({ address: ADDRESS, minutes: 5, fetchFn });

    expect(keepAwake.start()).toBe(true);
    expect(keepAwake.start()).toBe(false);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    keepAwake.stop();
  });

  it('stops asking once stopped', async () => {
    const fetchFn = answering();
    const keepAwake = new KeepAwake({ address: ADDRESS, minutes: 5, fetchFn });
    keepAwake.start();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);

    keepAwake.stop();
    expect(keepAwake.running).toBe(false);
    await vi.advanceTimersByTimeAsync(30 * MINUTE);

    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('logs nothing while the answers are fine', async () => {
    const log = vi.fn();
    const keepAwake = new KeepAwake({
      address: ADDRESS,
      minutes: 5,
      fetchFn: answering(),
      log,
    });
    keepAwake.start();
    await vi.advanceTimersByTimeAsync(15 * MINUTE);

    expect(log).not.toHaveBeenCalled();
    keepAwake.stop();
  });

  it('logs an answer that is not a success and keeps going', async () => {
    const log = vi.fn();
    const fetchFn = answering(503);
    const keepAwake = new KeepAwake({
      address: ADDRESS,
      minutes: 5,
      fetchFn,
      log,
    });
    keepAwake.start();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      `keep awake: ${ADDRESS} answered http 503`,
    );
    keepAwake.stop();
  });

  it('logs a request that fails, without throwing, and asks again next time', async () => {
    const log = vi.fn();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValue(new Response('ok'));
    const keepAwake = new KeepAwake({
      address: ADDRESS,
      minutes: 5,
      fetchFn,
      log,
    });

    await expect(keepAwake.ask()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(
      `keep awake: ${ADDRESS} did not answer (TypeError)`,
    );

    await keepAwake.ask();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('does not send a second request while one is unanswered', async () => {
    let release: (response: Response) => void = () => undefined;
    const fetchFn = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    const keepAwake = new KeepAwake({ address: ADDRESS, minutes: 1, fetchFn });
    keepAwake.start();

    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    release(new Response('ok'));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    keepAwake.stop();
  });

  it('gives each request a time limit', async () => {
    const fetchFn = answering();
    const keepAwake = new KeepAwake({
      address: ADDRESS,
      minutes: 5,
      fetchFn,
      timeoutMs: 2500,
    });

    await keepAwake.ask();

    const init = fetchFn.mock.calls[0][1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('KeepAwakeService', () => {
  function service(minutes: number) {
    const values: Record<string, unknown> = {
      KEEP_AWAKE_MINUTES: minutes,
      AUDIO_PUBLIC_BASE_URL: 'https://airang-ai.example/v1',
    };
    const config = {
      getOrThrow: (name: string) => values[name],
    } as unknown as ConfigService;
    return new KeepAwakeService(config);
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sets no timer when the setting is 0', () => {
    const keepAwake = service(0);

    keepAwake.onApplicationBootstrap();

    expect(vi.getTimerCount()).toBe(0);
    keepAwake.onModuleDestroy();
  });

  it('says in the log that it is on, and nothing when it is off', () => {
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    service(0).onApplicationBootstrap();
    expect(log).not.toHaveBeenCalled();

    const on = service(10);
    on.onApplicationBootstrap();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain(
      `asking ${ADDRESS} every 10 minutes`,
    );

    on.onModuleDestroy();
    log.mockRestore();
  });

  it('asks its own public health address and stops with the module', async () => {
    const fetchFn = answering();
    vi.stubGlobal('fetch', fetchFn);
    const keepAwake = service(10);

    keepAwake.onApplicationBootstrap();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toBe(ADDRESS);

    keepAwake.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
