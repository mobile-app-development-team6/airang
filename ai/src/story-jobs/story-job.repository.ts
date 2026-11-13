import type { Database } from '../database/database.js';

export type SentenceStatus = 'pending' | 'completed' | 'failed';

export interface StoryJobRecord {
  jobId: string;
  familyId: string;
  requestKey: string;
  fingerprint: string;
  storyId: string;
}

export interface JobSentenceRecord {
  sentenceId: string;
  voiceId: string;
  status: SentenceStatus;
  cacheKey: string | null;
  fileName: string | null;
  durationMs: number | null;
  errorCode: string | null;
}

interface JobRow {
  job_id: string;
  family_id: string;
  request_key: string;
  fingerprint: string;
  story_id: string;
}

interface SentenceRow {
  sentence_id: string;
  voice_id: string;
  status: SentenceStatus;
  cache_key: string | null;
  file_name: string | null;
  duration_ms: number | null;
  error_code: string | null;
}

const toJob = (row: JobRow): StoryJobRecord => ({
  jobId: row.job_id,
  familyId: row.family_id,
  requestKey: row.request_key,
  fingerprint: row.fingerprint,
  storyId: row.story_id,
});

const toSentence = (row: SentenceRow): JobSentenceRecord => ({
  sentenceId: row.sentence_id,
  voiceId: row.voice_id,
  status: row.status,
  cacheKey: row.cache_key,
  fileName: row.file_name,
  durationMs: row.duration_ms,
  errorCode: row.error_code,
});

/** The sentence text is not stored: only what is needed to answer for the job later. */
export class StoryJobRepository {
  constructor(private readonly db: Database) {}

  get(jobId: string): StoryJobRecord | null {
    const row = this.db
      .prepare('SELECT * FROM story_jobs WHERE job_id = ?')
      .get(jobId) as JobRow | undefined;
    return row ? toJob(row) : null;
  }

  findByRequest(familyId: string, requestKey: string): StoryJobRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM story_jobs WHERE family_id = ? AND request_key = ?',
      )
      .get(familyId, requestKey) as JobRow | undefined;
    return row ? toJob(row) : null;
  }

  /** Sentences in the order they were requested. */
  sentences(jobId: string): JobSentenceRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM story_job_sentences WHERE job_id = ? ORDER BY position',
      )
      .all(jobId) as unknown as SentenceRow[];
    return rows.map(toSentence);
  }

  /** Writes the job and all its sentences, or nothing. */
  create(
    job: StoryJobRecord,
    sentences: Array<{ sentenceId: string; voiceId: string }>,
  ): void {
    const insertSentence = this.db.prepare(
      `INSERT INTO story_job_sentences (job_id, position, sentence_id, voice_id, status)
       VALUES (?, ?, ?, ?, 'pending')`,
    );
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO story_jobs (job_id, family_id, request_key, fingerprint, story_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          job.jobId,
          job.familyId,
          job.requestKey,
          job.fingerprint,
          job.storyId,
          new Date().toISOString(),
        );
      sentences.forEach((sentence, position) => {
        insertSentence.run(
          job.jobId,
          position,
          sentence.sentenceId,
          sentence.voiceId,
        );
      });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  complete(
    jobId: string,
    sentenceId: string,
    audio: { cacheKey: string; fileName: string; durationMs: number },
  ): void {
    this.db
      .prepare(
        `UPDATE story_job_sentences
         SET status = 'completed', cache_key = ?, file_name = ?, duration_ms = ?, error_code = NULL
         WHERE job_id = ? AND sentence_id = ?`,
      )
      .run(audio.cacheKey, audio.fileName, audio.durationMs, jobId, sentenceId);
  }

  fail(jobId: string, sentenceId: string, errorCode: string): void {
    this.db
      .prepare(
        `UPDATE story_job_sentences
         SET status = 'failed', cache_key = NULL, file_name = NULL, duration_ms = NULL, error_code = ?
         WHERE job_id = ? AND sentence_id = ?`,
      )
      .run(errorCode, jobId, sentenceId);
  }

  /**
   * A sentence that was being generated when the process stopped will never
   * finish. Marks it failed so the caller can ask again. Returns how many.
   */
  failInterrupted(): number {
    const result = this.db
      .prepare(
        `UPDATE story_job_sentences SET status = 'failed', error_code = 'INTERRUPTED' WHERE status = 'pending'`,
      )
      .run();
    return Number(result.changes);
  }
}
