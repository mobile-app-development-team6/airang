import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { AI_ADAPTER, AiError } from '../ai/ai.contract.js';
import type { AiAdapter, JobResult } from '../ai/ai.contract.js';
import { FamilyService } from '../family/family.service.js';
interface Job {
  id: string;
  family_id: string;
  story_id: string;
  cache_key: string;
  adapter_mode: string;
  model_version: string;
  state: string;
  error_code: string | null;
  attempt_number: number;
  expires_at: Date | null;
}
interface Sentence {
  sentence_id: string;
  position: number;
  text_snapshot: string;
  voice_profile_id: string;
  voice_generation: number;
  external_voice_id: string;
  state: string;
}
interface Attempt {
  id: string;
  job_id: string;
  number: number;
  sentence_ids: string[];
  state: string;
  external_id: string | null;
  token: string | null;
  lease_until: Date | null;
  retries: number;
}
const conflict = (code: string) =>
  new ConflictException({
    code,
    message:
      'Story generation prerequisites or state changed; reload before retrying',
  });
/** A failed job that is being tried again is in progress, so a concurrent new request joins it instead of replacing it. */
const restarted =
  "UPDATE story_jobs SET state='queued',error_code=NULL,updated_at=now() WHERE id=$1 AND state='failed'";
@Injectable()
export class StoryJobsService {
  private readonly mode: string;
  private readonly model: string;
  private readonly ttl: number;
  /** How long status polls may keep failing with a retryable error before the job is marked failed. */
  private readonly pollGraceMs: number;
  /** First retryable poll failure per attempt. Lost on restart, which only restarts the grace period. */
  private readonly pollFailures = new Map<string, number>();
  /** How often a job that still hands out links is checked against the AI service. */
  private readonly linkCheckMs: number;
  /** When each such job was last known to exist upstream. */
  private readonly linkChecks = new Map<string, number>();
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
    @Inject(AI_ADAPTER) private readonly ai: AiAdapter,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.mode = config.get<string>('AI_ADAPTER') ?? 'disabled';
    this.model = config.get<string>('AI_MODEL_VERSION') ?? 'contract-v1';
    this.ttl = Number(config.get('AI_AUDIO_CACHE_TTL_SECONDS') ?? 300);
    if (
      !/^[\w.-]{1,80}$/.test(this.model) ||
      !Number.isInteger(this.ttl) ||
      this.ttl < 30 ||
      this.ttl > 3600
    )
      throw new Error('Invalid AI model version or audio cache TTL');
    const grace = Number(config.get('AI_POLL_GRACE_SECONDS') ?? 120);
    if (!Number.isInteger(grace) || grace < 0 || grace > 600)
      throw new Error('AI_POLL_GRACE_SECONDS must be an integer from 0 to 600');
    this.pollGraceMs = grace * 1000;
    const check = Number(config.get('AI_LINK_CHECK_SECONDS') ?? 30);
    if (!Number.isInteger(check) || check < 0 || check > 600)
      throw new Error('AI_LINK_CHECK_SECONDS must be an integer from 0 to 600');
    this.linkCheckMs = check * 1000;
  }
  private async source(m: EntityManager, familyId: string, storyId: string) {
    const [story] = await m.query(
      "SELECT id FROM catalog_items WHERE id=$1 AND kind='story' AND published",
      [storyId],
    );
    if (!story) throw conflict('STORY_UNAVAILABLE');
    const rows: Sentence[] = await m.query(
      `SELECT s.sentence_id,s.position,s.text AS text_snapshot,v.id AS voice_profile_id,v.generation AS voice_generation,v.external_id AS external_voice_id
      FROM story_sentences s LEFT JOIN story_casting_assignments a ON a.story_id=s.story_id AND a.family_id=$1 AND a.role_id=s.role_id
      LEFT JOIN family_members member ON member.family_id=$1 AND member.user_id=a.member_id
      LEFT JOIN voice_profiles v ON v.family_id=$1 AND v.owner_id=member.user_id AND v.state='ready' AND v.revoked_at IS NULL AND v.adapter_mode=$3
      WHERE s.story_id=$2 ORDER BY s.position`,
      [familyId, storyId, this.mode],
    );
    if (
      !rows.length ||
      rows.length > 500 ||
      rows.some((s) => !s.external_voice_id) ||
      rows.reduce((n, s) => n + s.text_snapshot.length, 0) > 100000
    )
      throw conflict('READY_CAST_VOICES_REQUIRED');
    const cacheKey = createHash('sha256')
      .update(JSON.stringify([familyId, storyId, this.mode, this.model, rows]))
      .digest('hex');
    return { rows, cacheKey };
  }
  private async authorized(id: string, userId: string) {
    const [row]: Job[] = await this.db.query(
      'SELECT * FROM story_jobs WHERE id=$1',
      [id],
    );
    if (!row)
      throw new NotFoundException({
        code: 'STORY_JOB_NOT_FOUND',
        message: 'Story job not found',
      });
    await this.families.requireMember(row.family_id, userId);
    return row;
  }
  private async invalidate(m: EntityManager, id: string, reason: string) {
    await m.query(
      "UPDATE story_jobs SET state='invalidated',error_code=$2,updated_at=now() WHERE id=$1",
      [id, reason],
    );
    await m.query(
      'UPDATE story_job_sentences SET audio_url=NULL,expires_at=NULL WHERE job_id=$1',
      [id],
    );
  }
  private async current(m: EntityManager, job: Job) {
    if (job.state === 'invalidated') return false;
    let changed =
      job.adapter_mode !== this.mode || job.model_version !== this.model;
    try {
      changed ||=
        (await this.source(m, job.family_id, job.story_id)).cacheKey !==
        job.cache_key;
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      changed = true;
    }
    if (
      changed ||
      (job.expires_at && new Date(job.expires_at).getTime() <= Date.now())
    ) {
      await this.invalidate(
        m,
        job.id,
        changed ? 'SOURCE_CHANGED' : 'CACHE_EXPIRED',
      );
      return false;
    }
    return true;
  }
  async create(familyId: string, storyId: string, userId: string, key: string) {
    if (this.mode === 'disabled')
      throw new ServiceUnavailableException({
        code: 'AI_DISABLED',
        message: 'AI adapter is not configured',
      });
    const result = await this.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        familyId,
      ]);
      await this.families.requireMember(familyId, userId, false, m);
      const [request] = await m.query(
        'SELECT job_id,story_id FROM story_job_requests WHERE family_id=$1 AND requested_by=$2 AND request_key=$3',
        [familyId, userId, key],
      );
      if (request) {
        if (request.story_id !== storyId)
          throw conflict('IDEMPOTENCY_CONFLICT');
        return { id: request.job_id as string, attemptId: undefined };
      }
      const source = await this.source(m, familyId, storyId);
      let [job]: Job[] = await m.query(
        "SELECT * FROM story_jobs WHERE family_id=$1 AND cache_key=$2 AND state<>'invalidated' FOR UPDATE",
        [familyId, source.cacheKey],
      );
      if (job && !(await this.current(m, job))) job = undefined!;
      // A job in which nothing was made has no audio to share. Handing it back
      // would leave the family unable to generate this cast again once its
      // retries are used up, so a new request replaces it. The same request key
      // still returns the old job above, and /retry keeps its upstream key.
      if (job?.state === 'failed') {
        await this.invalidate(m, job.id, 'SUPERSEDED');
        job = undefined!;
      }
      let attemptId: string | undefined;
      if (!job) {
        [job] = await m.query(
          "INSERT INTO story_jobs(family_id,story_id,cache_key,adapter_mode,model_version,state) VALUES($1,$2,$3,$4,$5,'queued') RETURNING *",
          [familyId, storyId, source.cacheKey, this.mode, this.model],
        );
        await m.query(
          `INSERT INTO story_job_sentences(job_id,family_id,sentence_id,position,text_snapshot,voice_profile_id,voice_generation,external_voice_id)
          SELECT $1,$2,sentence_id,position,text_snapshot,voice_profile_id,voice_generation,external_voice_id FROM jsonb_to_recordset($3::jsonb)
          AS s(sentence_id varchar(64),position int,text_snapshot text,voice_profile_id uuid,voice_generation int,external_voice_id varchar(128))`,
          [job.id, familyId, JSON.stringify(source.rows)],
        );
        const [attempt] = await m.query(
          'INSERT INTO story_job_attempts(job_id,number,sentence_ids) VALUES($1,1,$2) RETURNING id',
          [job.id, source.rows.map((s) => s.sentence_id)],
        );
        attemptId = attempt.id;
      }
      await m.query(
        'INSERT INTO story_job_requests(family_id,requested_by,request_key,story_id,job_id) VALUES($1,$2,$3,$4,$5)',
        [familyId, userId, key, storyId, job.id],
      );
      return { id: job.id, attemptId, shared: !attemptId };
    });
    if (result.attemptId) await this.submit(result.attemptId);
    // "Prepare again" on a job that already has links: the app asks because a
    // link stopped working, so the upstream job is checked now, not on a timer.
    else if (result.shared) await this.verifyLinks(result.id, true);
    return this.get(result.id, userId, false);
  }
  private async claim(attemptId: string) {
    return this.db.transaction(async (m) => {
      const [lookup]: Attempt[] = await m.query(
        'SELECT * FROM story_job_attempts WHERE id=$1',
        [attemptId],
      );
      if (!lookup) return null;
      const [job]: Job[] = await m.query(
        'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
        [lookup.job_id],
      );
      if (!(await this.current(m, job))) return null;
      const [attempt]: Attempt[] = await m.query(
        'SELECT * FROM story_job_attempts WHERE id=$1 FOR UPDATE',
        [attemptId],
      );
      if (
        attempt.number !== job.attempt_number ||
        attempt.external_id ||
        attempt.state !== 'submitting' ||
        (attempt.lease_until &&
          new Date(attempt.lease_until).getTime() > Date.now())
      )
        return null;
      const token = randomUUID();
      await m.query(
        "UPDATE story_job_attempts SET token=$2,lease_until=now()+interval '60 seconds' WHERE id=$1",
        [attemptId, token],
      );
      const sentences: Sentence[] = await m.query(
        'SELECT * FROM story_job_sentences WHERE job_id=$1 AND sentence_id=ANY($2::text[]) ORDER BY position',
        [job.id, attempt.sentence_ids],
      );
      return { job, attempt, token, sentences };
    });
  }
  private async submit(attemptId: string) {
    const claim = await this.claim(attemptId);
    if (!claim) return;
    try {
      const result = await this.ai.synthesize({
        familyId: claim.job.family_id,
        storyId: claim.job.story_id,
        idempotencyKey: attemptId,
        sentences: claim.sentences.map((s) => ({
          sentenceId: s.sentence_id,
          text: s.text_snapshot,
          voiceId: s.external_voice_id,
        })),
      });
      await this.apply(claim.job.id, claim.attempt, claim.token, result);
    } catch (error) {
      await this.fail(claim.job.id, attemptId, claim.token, error);
    }
  }
  private async fail(
    jobId: string,
    attemptId: string,
    token: string | null,
    error: unknown,
  ) {
    const code = error instanceof AiError ? error.code : 'UNAVAILABLE';
    await this.db.transaction(async (m) => {
      const [job]: Job[] = await m.query(
        'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
        [jobId],
      );
      if (!job || ['invalidated', 'completed'].includes(job.state)) return;
      const [attempt]: Attempt[] = await m.query(
        'SELECT * FROM story_job_attempts WHERE id=$1 AND token IS NOT DISTINCT FROM $2 AND number=$3 FOR UPDATE',
        [attemptId, token, job.attempt_number],
      );
      if (!attempt || (await this.settled(m, attempt))) return;
      const updated = await m.query(
        "WITH changed AS (UPDATE story_job_attempts SET state='failed',error_code=$3,lease_until=NULL WHERE id=$1 AND token IS NOT DISTINCT FROM $2 RETURNING id) SELECT * FROM changed",
        [attemptId, token, code],
      );
      if (updated.length)
        await m.query(
          "UPDATE story_jobs SET state=CASE WHEN EXISTS(SELECT 1 FROM story_job_sentences WHERE job_id=$1 AND state='completed') THEN 'partial' ELSE 'failed' END,error_code=$2,updated_at=now() WHERE id=$1",
          [jobId, code],
        );
    });
  }
  private async apply(
    jobId: string,
    expected: Attempt,
    token: string | null,
    result: JobResult,
  ) {
    if (
      result.sentences.length !== expected.sentence_ids.length ||
      new Set(result.sentences.map((s) => s.sentenceId)).size !==
        expected.sentence_ids.length ||
      result.sentences.some(
        (s) => !expected.sentence_ids.includes(s.sentenceId),
      )
    )
      throw new AiError('INVALID_RESPONSE');
    const now = Date.now();
    if (
      this.mode === 'http' &&
      result.sentences.some(
        (s) =>
          s.status === 'completed' &&
          (!s.audioUrl ||
            !s.expiresAt ||
            !Number.isFinite(Date.parse(s.expiresAt)) ||
            Date.parse(s.expiresAt) <= now),
      )
    )
      throw new AiError('INVALID_RESPONSE');
    const applied = await this.db.transaction(async (m) => {
      const [job]: Job[] = await m.query(
        'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
        [jobId],
      );
      if (
        !job ||
        !(await this.current(m, job)) ||
        job.attempt_number !== expected.number
      )
        return false;
      const [attempt]: Attempt[] = await m.query(
        'SELECT * FROM story_job_attempts WHERE id=$1 FOR UPDATE',
        [expected.id],
      );
      if (attempt.token !== token) return false;
      if (await this.settled(m, attempt)) return false;
      for (const s of result.sentences) {
        const expiry =
          s.status === 'completed'
            ? new Date(
                Math.min(
                  now + this.ttl * 1000,
                  s.expiresAt ? Date.parse(s.expiresAt) : Infinity,
                ),
              )
            : null;
        await m.query(
          'UPDATE story_job_sentences SET state=$3,audio_url=$4,expires_at=$5,error_code=$6 WHERE job_id=$1 AND sentence_id=$2',
          [
            jobId,
            s.sentenceId,
            s.status,
            this.mode === 'http' ? (s.audioUrl ?? null) : null,
            expiry,
            s.errorCode ?? null,
          ],
        );
      }
      await m.query(
        'UPDATE story_job_attempts SET state=$2,external_id=$3,error_code=NULL,lease_until=NULL WHERE id=$1',
        [attempt.id, result.status, result.jobId],
      );
      const [counts] = await m.query(
        "SELECT count(*)::int AS total,count(*) FILTER(WHERE state='completed')::int AS completed,count(*) FILTER(WHERE state='failed')::int AS failed,min(expires_at) AS expiry FROM story_job_sentences WHERE job_id=$1",
        [jobId],
      );
      const state =
        counts.total === counts.completed
          ? 'completed'
          : counts.completed
            ? 'partial'
            : counts.total === counts.failed
              ? 'failed'
              : result.status === 'queued'
                ? 'queued'
                : 'running';
      await m.query(
        'UPDATE story_jobs SET state=$2,error_code=NULL,expires_at=$3,updated_at=now() WHERE id=$1',
        [jobId, state, counts.expiry],
      );
      return true;
    });
    this.pollFailures.delete(expected.id);
    // The AI service has just answered for this job.
    if (applied) this.linkChecks.set(jobId, Date.now());
    if (
      applied &&
      expected.number > 1 &&
      result.sentences.every((s) => s.status !== 'pending')
    )
      try {
        await this.refreshLinks(jobId, expected.number);
      } catch {
        // Best effort: the job then expires with its oldest link, as before.
      }
  }
  /**
   * A retry finishes minutes after the first attempt, and a job expires with
   * its oldest link. Asking the earlier upstream jobs again gives the sentences
   * they completed a link as fresh as the retried ones.
   */
  private async refreshLinks(jobId: string, current: number) {
    const earlier: Attempt[] = await this.db.query(
      'SELECT * FROM story_job_attempts WHERE job_id=$1 AND number<$2 AND external_id IS NOT NULL ORDER BY number',
      [jobId, current],
    );
    for (const attempt of earlier) {
      let result: JobResult;
      try {
        result = await this.ai.getJob(attempt.external_id!);
      } catch {
        continue;
      }
      await this.db.transaction(async (m) => {
        const [job]: Job[] = await m.query(
          'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
          [jobId],
        );
        if (
          !job ||
          !(await this.current(m, job)) ||
          job.attempt_number !== current
        )
          return;
        const now = Date.now();
        for (const s of result.sentences) {
          if (s.status !== 'completed') continue;
          const upstream = s.expiresAt ? Date.parse(s.expiresAt) : Infinity;
          if (
            this.mode === 'http' &&
            (!s.audioUrl || !Number.isFinite(upstream) || upstream <= now)
          )
            continue;
          await m.query(
            `UPDATE story_job_sentences SET audio_url=$3,expires_at=$4 WHERE job_id=$1 AND sentence_id=$2::text AND state='completed' AND expires_at<$4
            AND NOT EXISTS(SELECT 1 FROM story_job_attempts a WHERE a.job_id=$1 AND a.number>$5 AND $2::text=ANY(a.sentence_ids))`,
            [
              jobId,
              s.sentenceId,
              this.mode === 'http' ? (s.audioUrl ?? null) : null,
              new Date(Math.min(now + this.ttl * 1000, upstream)),
              attempt.number,
            ],
          );
        }
        await m.query(
          'UPDATE story_jobs SET expires_at=(SELECT min(expires_at) FROM story_job_sentences WHERE job_id=$1) WHERE id=$1',
          [jobId],
        );
      });
    }
  }
  /**
   * The AI service no longer knows the upstream job: it restarted without its
   * records, so the audio behind any link of this job is gone as well. The
   * current attempt takes every sentence again under a bounded retry count.
   */
  private async resubmit(jobId: string, seen: Attempt) {
    const resubmitted = await this.db.transaction(async (m) => {
      const [job]: Job[] = await m.query(
        'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
        [jobId],
      );
      if (
        !job ||
        !(await this.current(m, job)) ||
        job.attempt_number !== seen.number
      )
        return false;
      const [attempt]: Attempt[] = await m.query(
        'SELECT * FROM story_job_attempts WHERE id=$1 FOR UPDATE',
        [seen.id],
      );
      if (
        !attempt ||
        attempt.external_id !== seen.external_id ||
        attempt.token !== seen.token ||
        attempt.retries >= 3
      )
        return false;
      await m.query(
        "UPDATE story_job_sentences SET state='pending',audio_url=NULL,expires_at=NULL,error_code=NULL WHERE job_id=$1",
        [jobId],
      );
      await m.query(
        "UPDATE story_job_attempts SET state='submitting',external_id=NULL,token=NULL,lease_until=NULL,error_code=NULL,retries=retries+1,sentence_ids=(SELECT array_agg(sentence_id ORDER BY position) FROM story_job_sentences WHERE job_id=$2) WHERE id=$1",
        [attempt.id, jobId],
      );
      await m.query(
        "UPDATE story_jobs SET state='queued',error_code=NULL,expires_at=NULL,updated_at=now() WHERE id=$1",
        [jobId],
      );
      return true;
    });
    if (resubmitted) await this.submit(seen.id);
    return resubmitted;
  }
  private async settled(m: EntityManager, attempt: Attempt) {
    if (
      !attempt.external_id ||
      !['completed', 'partial', 'failed'].includes(attempt.state)
    )
      return false;
    const [row] = await m.query(
      "SELECT count(*)::int AS n FROM story_job_sentences WHERE job_id=$1 AND sentence_id=ANY($2::text[]) AND state='pending'",
      [attempt.job_id, attempt.sentence_ids],
    );
    return row.n === 0;
  }
  async get(id: string, userId: string, poll = true) {
    const job = await this.authorized(id, userId);
    const valid = await this.db.transaction(async (m) => {
      const [row]: Job[] = await m.query(
        'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
        [id],
      );
      return this.current(m, row);
    });
    if (valid && poll) {
      const [attempt]: Attempt[] = await this.db.query(
        'SELECT * FROM story_job_attempts WHERE job_id=$1 AND number=$2',
        [id, job.attempt_number],
      );
      if (
        attempt.external_id &&
        ['queued', 'running', 'partial'].includes(attempt.state)
      ) {
        const [pending] = await this.db.query(
          "SELECT count(*)::int AS n FROM story_job_sentences WHERE job_id=$1 AND sentence_id=ANY($2::text[]) AND state='pending'",
          [id, attempt.sentence_ids],
        );
        if (pending.n)
          try {
            await this.apply(
              id,
              attempt,
              attempt.token,
              await this.ai.getJob(attempt.external_id),
            );
          } catch (error) {
            if (!(await this.recovered(id, attempt, error)))
              await this.fail(id, attempt.id, attempt.token, error);
          }
        else await this.verifyLinks(id);
      } else await this.verifyLinks(id);
    }
    const [row] = await this.db.query(
      'SELECT id,story_id AS "storyId",state,error_code AS "errorCode",adapter_mode AS "adapterMode",attempt_number AS "attemptNumber",expires_at AS "expiresAt",created_at AS "createdAt" FROM story_jobs WHERE id=$1',
      [id],
    );
    const sentences = await this.db.query(
      `SELECT s.sentence_id AS "sentenceId",s.position,s.state,s.error_code AS "errorCode",
      CASE WHEN j.state<>'invalidated' AND v.state='ready' AND v.revoked_at IS NULL AND v.generation=s.voice_generation AND s.expires_at>now() AND j.adapter_mode='http' THEN s.audio_url END AS "audioUrl",
      s.expires_at AS "expiresAt" FROM story_job_sentences s JOIN story_jobs j ON j.id=s.job_id JOIN voice_profiles v ON v.id=s.voice_profile_id WHERE s.job_id=$1 ORDER BY s.position`,
      [id],
    );
    return {
      ...row,
      simulated: row.adapterMode === 'mock',
      audioReady:
        row.state === 'completed' &&
        row.adapterMode === 'http' &&
        sentences.every((s: { audioUrl: string | null }) => !!s.audioUrl),
      sentences,
    };
  }
  /**
   * A finished job is never polled, so when the AI service restarts without
   * its records the links of that job answer 403/404 until they expire and the
   * app keeps playing a dead link. While a job still hands out links it is
   * therefore asked about now and then. An upstream job that is gone is
   * submitted again like any lost job; once that is no longer allowed the job
   * ends the way an expired one does, so the app prepares a new one.
   */
  private async verifyLinks(id: string, now = false) {
    if (this.mode !== 'http') return;
    const at = Date.now();
    if (!now && at - (this.linkChecks.get(id) ?? 0) < this.linkCheckMs) return;
    const [job]: Job[] = await this.db.query(
      "SELECT * FROM story_jobs WHERE id=$1 AND state<>'invalidated' AND expires_at>now()",
      [id],
    );
    if (!job) return;
    const [attempt]: Attempt[] = await this.db.query(
      'SELECT * FROM story_job_attempts WHERE job_id=$1 AND number=$2',
      [id, job.attempt_number],
    );
    if (!attempt?.external_id) return;
    if (this.linkChecks.size > 1000) this.linkChecks.clear();
    this.linkChecks.set(id, at);
    try {
      await this.ai.getJob(attempt.external_id);
    } catch (error) {
      // Anything but "no such job" says nothing about the links.
      if (!(error instanceof AiError) || error.code !== 'NOT_FOUND') return;
      if (await this.resubmit(id, attempt)) return;
      await this.db.transaction(async (m) => {
        const [current]: Job[] = await m.query(
          'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
          [id],
        );
        if (
          current &&
          current.state !== 'invalidated' &&
          current.attempt_number === attempt.number
        )
          await this.invalidate(m, id, 'CACHE_EXPIRED');
      });
    }
  }
  /** Whether a failed status poll leaves the job as it was instead of failing it. */
  private async recovered(id: string, attempt: Attempt, error: unknown) {
    if (!(error instanceof AiError)) return false;
    if (error.code === 'NOT_FOUND') return this.resubmit(id, attempt);
    if (!error.retryable) return false;
    // One slow or refused poll says nothing about the upstream job. The last
    // known state is returned until polls have kept failing for a while.
    const now = Date.now();
    if (this.pollFailures.size > 1000) this.pollFailures.clear();
    const first = this.pollFailures.get(attempt.id) ?? now;
    if (now - first >= this.pollGraceMs) {
      this.pollFailures.delete(attempt.id);
      return false;
    }
    this.pollFailures.set(attempt.id, first);
    return true;
  }
  async retry(id: string, userId: string, key: string) {
    const job = await this.authorized(id, userId);
    const action = await this.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        job.family_id,
      ]);
      await this.families.requireMember(job.family_id, userId, false, m);
      const [current]: Job[] = await m.query(
        'SELECT * FROM story_jobs WHERE id=$1 FOR UPDATE',
        [id],
      );
      if (!(await this.current(m, current))) return { invalid: true };
      const [seen] = await m.query(
        'SELECT attempt_id FROM story_job_retries WHERE job_id=$1 AND requested_by=$2 AND request_key=$3',
        [id, userId, key],
      );
      if (seen) return {};
      let [attempt]: Attempt[] = await m.query(
        'SELECT * FROM story_job_attempts WHERE job_id=$1 AND number=$2 FOR UPDATE',
        [id, current.attempt_number],
      );
      let submit = false;
      if (attempt.state === 'failed' && !attempt.external_id) {
        if (attempt.retries >= 3) throw conflict('RETRY_LIMIT');
        await m.query(
          "UPDATE story_job_attempts SET state='submitting',retries=retries+1,token=NULL,lease_until=NULL WHERE id=$1",
          [attempt.id],
        );
        await m.query(restarted, [id]);
        submit = true;
      } else if (['partial', 'failed'].includes(attempt.state)) {
        const pending = await m.query(
          "SELECT sentence_id FROM story_job_sentences WHERE job_id=$1 AND sentence_id=ANY($2::text[]) AND state='pending'",
          [id, attempt.sentence_ids],
        );
        const failed: { sentence_id: string }[] = await m.query(
          "SELECT sentence_id FROM story_job_sentences WHERE job_id=$1 AND state='failed' ORDER BY position",
          [id],
        );
        if (pending.length && attempt.state === 'failed') {
          if (attempt.retries >= 3) throw conflict('RETRY_LIMIT');
          await m.query(
            "UPDATE story_job_attempts SET state='running',error_code=NULL,retries=retries+1 WHERE id=$1",
            [attempt.id],
          );
          await m.query(
            "UPDATE story_jobs SET state='running',error_code=NULL WHERE id=$1",
            [id],
          );
        } else if (!pending.length && failed.length) {
          if (current.attempt_number >= 3) throw conflict('RETRY_LIMIT');
          [attempt] = await m.query(
            'INSERT INTO story_job_attempts(job_id,number,sentence_ids) VALUES($1,$2,$3) RETURNING *',
            [id, current.attempt_number + 1, failed.map((s) => s.sentence_id)],
          );
          await m.query(
            'UPDATE story_jobs SET attempt_number=attempt_number+1 WHERE id=$1',
            [id],
          );
          await m.query(restarted, [id]);
          submit = true;
        }
      } else if (
        attempt.state === 'submitting' &&
        (!attempt.lease_until ||
          new Date(attempt.lease_until).getTime() <= Date.now())
      ) {
        if (attempt.retries >= 3) throw conflict('RETRY_LIMIT');
        await m.query(
          'UPDATE story_job_attempts SET retries=retries+1,token=NULL WHERE id=$1',
          [attempt.id],
        );
        submit = true;
      }
      await m.query(
        'INSERT INTO story_job_retries(job_id,requested_by,request_key,attempt_id) VALUES($1,$2,$3,$4)',
        [id, userId, key, attempt.id],
      );
      return { attemptId: submit ? attempt.id : undefined };
    });
    if (action.invalid) throw conflict('STORY_JOB_INVALIDATED');
    if (action.attemptId) await this.submit(action.attemptId);
    return this.get(id, userId, false);
  }
}
