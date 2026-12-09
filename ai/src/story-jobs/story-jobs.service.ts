import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { audioAddressProblem } from '../audio/audio-address.js';
import { AudioCache } from '../audio/audio-cache.js';
import { AudioUrlSigner } from '../audio/audio-url.js';
import {
  SentenceAudioError,
  SentenceAudioService,
} from '../audio/sentence-audio.service.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/database.js';
import { VOICE_PROVIDER } from '../provider/voice-provider.js';
import type { VoiceProvider } from '../provider/voice-provider.js';
import { StoryJobRepository } from './story-job.repository.js';
import type { JobSentenceRecord } from './story-job.repository.js';
import type { CreateStoryJobRequest } from './story-job-request.js';

/**
 * queued    : nothing has finished yet
 * running   : some sentences are still being generated
 * completed : every sentence has audio
 * failed    : every sentence failed
 * partial   : generation ended with some sentences failed
 */
export type JobStatus =
  'queued' | 'running' | 'partial' | 'completed' | 'failed';

export interface JobSentenceView {
  sentenceId: string;
  status: 'pending' | 'completed' | 'failed';
  audioUrl?: string;
  expiresAt?: string;
  /** Length of the clip. Not part of the backend contract yet. */
  durationMs?: number;
  errorCode?: string;
}

export interface JobView {
  jobId: string;
  status: JobStatus;
  sentences: JobSentenceView[];
}

type Outcome = 'generated' | 'cached' | 'failed';

function statusOf(sentences: JobSentenceView[]): JobStatus {
  const count = (status: JobSentenceView['status']) =>
    sentences.filter((sentence) => sentence.status === status).length;
  const pending = count('pending');
  if (pending === sentences.length) return 'queued';
  if (pending > 0) return 'running';
  if (count('completed') === sentences.length) return 'completed';
  if (count('failed') === sentences.length) return 'failed';
  return 'partial';
}

@Injectable()
export class StoryJobsService implements OnModuleInit {
  private readonly logger = new Logger(StoryJobsService.name);
  private readonly jobs: StoryJobRepository;
  /** Jobs being generated in this process, by jobId. They never reject. */
  private readonly running = new Map<string, Promise<void>>();
  private readonly submitWaitMs: number;
  /** Why the backend would refuse this service's audio links, or null. */
  private readonly addressProblem: string | null;

  constructor(
    @Inject(DATABASE) db: Database,
    @Inject(VOICE_PROVIDER) private readonly provider: VoiceProvider,
    @Inject(SentenceAudioService)
    private readonly sentenceAudio: SentenceAudioService,
    @Inject(AudioCache) private readonly cache: AudioCache,
    @Inject(AudioUrlSigner) private readonly signer: AudioUrlSigner,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.jobs = new StoryJobRepository(db);
    this.submitWaitMs = config.getOrThrow<number>('JOB_SUBMIT_WAIT_MS');
    this.addressProblem = config.getOrThrow<boolean>('ALLOW_LOCAL_AUDIO_LINKS')
      ? null
      : audioAddressProblem(signer.baseUrl);
  }

  onModuleInit(): void {
    this.jobs.failInterrupted();
  }

  async create(request: CreateStoryJobRequest): Promise<JobView> {
    // No await before the rows are written: two identical requests cannot both start a job.
    const existing = this.jobs.findByRequest(
      request.familyId,
      request.idempotencyKey,
    );
    if (existing) {
      if (existing.fingerprint !== request.fingerprint) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'This request key was used with a different request',
        });
      }
      // A repeat never generates again. The backend asks for failed sentences with a new key.
      return this.settle(existing.jobId);
    }
    if (this.provider.name === 'disabled') {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_DISABLED',
        message: 'No voice provider is configured',
      });
    }
    // Before anything is made: the backend would refuse every link of this
    // job, and a real provider would have been paid for all of them by then.
    if (this.addressProblem) {
      this.logger.warn(
        `story job refused before any sentence was made: ${this.addressProblem}`,
      );
      throw new ServiceUnavailableException({
        code: 'AUDIO_ADDRESS_NOT_USABLE',
        message: `No sentence was made. ${this.addressProblem}`,
      });
    }

    const jobId = `j_${randomUUID().replaceAll('-', '')}`;
    this.jobs.create(
      {
        jobId,
        familyId: request.familyId,
        requestKey: request.idempotencyKey,
        fingerprint: request.fingerprint,
        storyId: request.storyId,
      },
      request.sentences,
    );
    // Submitted in story order, and the provider queue keeps that order,
    // so the first page is ready first.
    const task = Promise.allSettled(
      request.sentences.map((sentence) => this.generate(jobId, sentence)),
    ).then((results) => {
      const outcomes = results.map((result) =>
        result.status === 'fulfilled' ? result.value : 'failed',
      );
      const count = (outcome: Outcome) =>
        outcomes.filter((value) => value === outcome).length;
      // What a real provider charges for: the characters of the sentences it
      // read, not of the ones that came from the cache.
      const characters = request.sentences.reduce(
        (sum, sentence, index) =>
          outcomes[index] === 'generated' ? sum + sentence.text.length : sum,
        0,
      );
      // How many provider calls a job cost. Ids and counts only, never text.
      this.logger.log(
        `job ${jobId}: ${results.length} sentences, ${count('generated')} generated (${characters} characters), ${count('cached')} from cache, ${count('failed')} failed`,
      );
    });
    this.running.set(jobId, task);
    void task.finally(() => this.running.delete(jobId));
    return this.settle(jobId);
  }

  get(jobId: string): JobView {
    if (!this.jobs.get(jobId)) {
      throw new NotFoundException({
        code: 'JOB_NOT_FOUND',
        message: 'Story job not found',
      });
    }
    const sentences = this.jobs
      .sentences(jobId)
      .map((sentence) => this.describe(jobId, sentence));
    return { jobId, status: statusOf(sentences), sentences };
  }

  /** One sentence. A failure is recorded on that sentence and never thrown. */
  private async generate(
    jobId: string,
    sentence: { sentenceId: string; text: string; voiceId: string },
  ): Promise<Outcome> {
    try {
      const audio = await this.sentenceAudio.synthesize({
        voiceId: sentence.voiceId,
        text: sentence.text,
      });
      this.jobs.complete(jobId, sentence.sentenceId, audio);
      return audio.cached ? 'cached' : 'generated';
    } catch (error) {
      this.jobs.fail(
        jobId,
        sentence.sentenceId,
        error instanceof SentenceAudioError ? error.code : 'INTERNAL_ERROR',
      );
      return 'failed';
    }
  }

  private describe(
    jobId: string,
    sentence: JobSentenceRecord,
  ): JobSentenceView {
    const { sentenceId } = sentence;
    if (sentence.status === 'pending') return { sentenceId, status: 'pending' };
    if (sentence.status === 'completed') {
      // The audio disappears when its voice is deleted. Never hand out a dead link.
      const stillThere =
        sentence.cacheKey !== null &&
        sentence.fileName !== null &&
        this.cache.get(sentence.cacheKey)?.fileName === sentence.fileName;
      if (stillThere && sentence.fileName !== null) {
        return {
          sentenceId,
          status: 'completed',
          ...this.signer.sign(sentence.fileName),
          ...(sentence.durationMs !== null
            ? { durationMs: sentence.durationMs }
            : {}),
        };
      }
      this.jobs.fail(jobId, sentenceId, 'AUDIO_REMOVED');
      return { sentenceId, status: 'failed', errorCode: 'AUDIO_REMOVED' };
    }
    return {
      sentenceId,
      status: 'failed',
      errorCode: sentence.errorCode ?? 'INTERNAL_ERROR',
    };
  }

  /** Gives a new job a moment, so one that is fully cached answers "completed" at once. */
  private async settle(jobId: string): Promise<JobView> {
    const task = this.running.get(jobId);
    if (task && this.submitWaitMs > 0) {
      const timer = new AbortController();
      await Promise.race([
        task,
        delay(this.submitWaitMs, undefined, { signal: timer.signal }).catch(
          () => undefined,
        ),
      ]);
      timer.abort();
    } else if (task) {
      // Cached sentences finish without waiting on anything; let them land.
      await Promise.race([
        task,
        new Promise((resolve) => setImmediate(resolve)),
      ]);
    }
    return this.get(jobId);
  }
}
