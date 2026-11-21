import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { vi } from 'vitest';
import { HostedCleanupService } from './hosted-cleanup.service.js';
import type { AccountsService } from './accounts/accounts.service.js';
import type { VoicesService } from './voices/voices.service.js';
import type { MediaService } from './media/media.service.js';

it('retries persisted cleanup after provider failure and prevents overlapping runs', async () => {
  vi.useFakeTimers();
  const warning = vi
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => {});
  let finish!: (value: { remaining: number }) => void;
  const voiceCleanup = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockRejectedValueOnce(new Error('provider unavailable'))
    .mockResolvedValue({ remaining: 0 });
  const accountCleanup = vi.fn().mockResolvedValue({ remaining: 0 });
  const mediaCleanup = vi.fn().mockResolvedValue({ remaining: 0 });
  const fileCleanup = vi.fn().mockResolvedValue({ remaining: 0 });
  const worker = new HostedCleanupService(
    new ConfigService({ HOSTED_CLEANUP_ENABLED: 'true' }),
    { processPending: accountCleanup } as unknown as AccountsService,
    { processPendingDeletions: voiceCleanup } as unknown as VoicesService,
    {
      cleanupPublicCopies: mediaCleanup,
      processPendingDeletions: fileCleanup,
    } as unknown as MediaService,
  );
  try {
    worker.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(120000);
    expect(voiceCleanup).toHaveBeenCalledTimes(1);
    finish({ remaining: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(accountCleanup).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60000);
    expect(accountCleanup).toHaveBeenCalledTimes(2);
    expect(mediaCleanup).toHaveBeenCalledTimes(2);
    expect(fileCleanup).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60000);
    expect(voiceCleanup).toHaveBeenCalledTimes(3);
  } finally {
    await worker.onApplicationShutdown();
    warning.mockRestore();
    vi.useRealTimers();
  }
});
