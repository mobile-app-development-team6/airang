import { ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { HealthController, READY_TIMEOUT_MS } from './health.controller.js';

describe('HealthController', () => {
  const controller = (query: () => Promise<unknown>) =>
    new HealthController({ query } as unknown as DataSource);

  it('reports that the API process is running without asking the database', () => {
    const query = vi.fn();
    expect(controller(query).check()).toEqual({
      status: 'ok',
      service: 'airang-backend',
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('reports ready when the database answers', async () => {
    await expect(controller(async () => [{ n: 1 }]).ready()).resolves.toEqual({
      status: 'ok',
      service: 'airang-backend',
      database: 'ok',
    });
  });

  it('reports not ready when the database fails or does not answer in time', async () => {
    await expect(
      controller(async () => {
        throw new Error('connection refused');
      }).ready(),
    ).rejects.toMatchObject({
      response: { code: 'DATABASE_UNAVAILABLE' },
    });
    vi.useFakeTimers();
    try {
      const pending = controller(() => new Promise(() => {})).ready();
      const outcome = expect(pending).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS);
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  });
});
