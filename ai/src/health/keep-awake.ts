import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface KeepAwakeOptions {
  /** The service's own health address, as the outside world reaches it. */
  address: string;
  /** How often to ask. 0 turns it off. */
  minutes: number;
  fetchFn?: typeof fetch;
  log?: (message: string) => void;
  /** How long one request may take before it counts as unanswered. */
  timeoutMs?: number;
}

/** GET /v1/health under the public address the audio links use. */
export function healthAddress(audioBaseUrl: string): string {
  return `${audioBaseUrl.replace(/\/+$/, '')}/health`;
}

/**
 * A free host stops a service that got no request from outside for 15
 * minutes, and wipes its disk when it does: the audio that was made and the
 * job records are gone, and the next request waits about a minute for the
 * service to start, which is longer than the backend waits. Asking for our
 * own health through the public address is a request from outside.
 *
 * Off unless KEEP_AWAKE_MINUTES is set, because staying awake uses the host's
 * free hours all month. See docs/deployment.md.
 */
export class KeepAwake {
  private readonly fetchFn: typeof fetch;
  private readonly log: (message: string) => void;
  private readonly timeoutMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private asking = false;

  constructor(private readonly options: KeepAwakeOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.log = options.log ?? (() => undefined);
    this.timeoutMs = options.timeoutMs ?? 10000;
  }

  get running(): boolean {
    return this.timer !== null;
  }

  /** Returns whether it started. Does nothing when off or already running. */
  start(): boolean {
    if (this.options.minutes <= 0 || this.timer) return false;
    this.timer = setInterval(
      () => void this.ask(),
      this.options.minutes * 60_000,
    );
    // Never the reason the process stays up.
    this.timer.unref?.();
    return true;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One request. A failure is logged and never thrown: the next one may work. */
  async ask(): Promise<void> {
    // A slow answer must not pile requests up behind it.
    if (this.asking) return;
    this.asking = true;
    try {
      const response = await this.fetchFn(this.options.address, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      // The body is not needed, and leaving it unread would hold the connection.
      await response.body?.cancel();
      if (!response.ok) {
        this.log(
          `keep awake: ${this.options.address} answered http ${response.status}`,
        );
      }
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown error';
      this.log(
        `keep awake: ${this.options.address} did not answer (${reason})`,
      );
    } finally {
      this.asking = false;
    }
  }
}

@Injectable()
export class KeepAwakeService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('KeepAwake');
  private readonly keepAwake: KeepAwake;
  private readonly minutes: number;
  private readonly address: string;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.minutes = config.getOrThrow<number>('KEEP_AWAKE_MINUTES');
    this.address = healthAddress(
      config.getOrThrow<string>('AUDIO_PUBLIC_BASE_URL'),
    );
    this.keepAwake = new KeepAwake({
      address: this.address,
      minutes: this.minutes,
      log: (message) => this.logger.warn(message),
    });
  }

  onApplicationBootstrap(): void {
    if (this.keepAwake.start()) {
      this.logger.log(
        `asking ${this.address} every ${this.minutes} minutes so the host does not put the service to sleep`,
      );
    }
  }

  onModuleDestroy(): void {
    this.keepAwake.stop();
  }
}
