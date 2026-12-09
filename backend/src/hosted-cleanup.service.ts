import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountsService } from './accounts/accounts.service.js';
import { VoicesService } from './voices/voices.service.js';
import { MediaService } from './media/media.service.js';

/** Runs only while a free host is awake. Pending work survives sleep in PostgreSQL. */
@Injectable()
export class HostedCleanupService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly logger = new Logger(HostedCleanupService.name);
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(VoicesService) private readonly voices: VoicesService,
    @Inject(MediaService) private readonly media: MediaService,
  ) {}
  onApplicationBootstrap() {
    if (this.config.get('HOSTED_CLEANUP_ENABLED') !== 'true') return;
    this.timer = setInterval(() => this.tick(), 60000);
    this.timer.unref();
    this.tick();
  }
  private tick() {
    if (this.running) return;
    this.running = this.clean().finally(() => {
      this.running = undefined;
    });
  }
  private async clean() {
    const tasks = [
      ['voices', () => this.voices.processPendingDeletions()],
      ['accounts', () => this.accounts.processPending()],
      ['public-media', () => this.media.cleanupPublicCopies()],
      ['media', () => this.media.processPendingDeletions()],
    ] as const;
    for (const [name, task] of tasks) {
      try {
        const result = await task();
        if (result.remaining)
          this.logger.warn(`${name}: deletion work remains pending`);
      } catch {
        this.logger.warn(
          `${name}: cleanup failed; will retry while host is awake`,
        );
      }
    }
  }
  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }
}
