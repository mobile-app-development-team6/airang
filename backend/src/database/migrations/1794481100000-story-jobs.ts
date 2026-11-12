import type { MigrationInterface, QueryRunner } from 'typeorm';
export class StoryJobs1794481100000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    await r.query(
      'ALTER TABLE voice_profiles ADD CONSTRAINT voice_family_unique UNIQUE(id,family_id)',
    );
    await r.query(`CREATE TABLE story_jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      story_id uuid NOT NULL REFERENCES catalog_items(id), cache_key char(64) NOT NULL,
      adapter_mode varchar(8) NOT NULL CHECK(adapter_mode IN ('mock','http')), model_version varchar(80) NOT NULL,
      state varchar(16) NOT NULL CHECK(state IN ('queued','running','partial','completed','failed','invalidated')),
      error_code varchar(80), attempt_number integer NOT NULL DEFAULT 1 CHECK(attempt_number BETWEEN 1 AND 3),
      expires_at timestamptz(3), created_at timestamptz(3) NOT NULL DEFAULT now(),updated_at timestamptz(3) NOT NULL DEFAULT now(), UNIQUE(id,family_id)
    )`);
    await r.query(
      "CREATE UNIQUE INDEX story_job_cache_idx ON story_jobs(family_id,cache_key) WHERE state<>'invalidated'",
    );
    await r.query(`CREATE TABLE story_job_sentences (
      job_id uuid NOT NULL,family_id uuid NOT NULL,sentence_id varchar(64) NOT NULL,position integer NOT NULL,
      text_snapshot varchar(2000) NOT NULL,voice_profile_id uuid NOT NULL,voice_generation integer NOT NULL,external_voice_id varchar(128) NOT NULL,
      state varchar(12) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','completed','failed')),audio_url text,expires_at timestamptz(3),error_code varchar(80),
      PRIMARY KEY(job_id,sentence_id),UNIQUE(job_id,position),
      FOREIGN KEY(job_id,family_id) REFERENCES story_jobs(id,family_id) ON DELETE CASCADE,
      FOREIGN KEY(voice_profile_id,family_id) REFERENCES voice_profiles(id,family_id)
    )`);
    await r.query(
      'CREATE INDEX job_sentence_voice_idx ON story_job_sentences(voice_profile_id)',
    );
    await r.query(`CREATE TABLE story_job_attempts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_id uuid NOT NULL REFERENCES story_jobs(id) ON DELETE CASCADE,
      number integer NOT NULL CHECK(number BETWEEN 1 AND 3),sentence_ids text[] NOT NULL,
      state varchar(16) NOT NULL DEFAULT 'submitting',external_id varchar(128),error_code varchar(80),
      token uuid,lease_until timestamptz,retries integer NOT NULL DEFAULT 0 CHECK(retries BETWEEN 0 AND 3),
      created_at timestamptz(3) NOT NULL DEFAULT now(),UNIQUE(job_id,number)
    )`);
    await r.query(`CREATE TABLE story_job_requests (
      family_id uuid NOT NULL,requested_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_key uuid NOT NULL,story_id uuid NOT NULL,job_id uuid NOT NULL,
      PRIMARY KEY(family_id,requested_by,request_key),FOREIGN KEY(job_id,family_id) REFERENCES story_jobs(id,family_id) ON DELETE CASCADE
    )`);
    await r.query(`CREATE TABLE story_job_retries (
      job_id uuid NOT NULL REFERENCES story_jobs(id) ON DELETE CASCADE,requested_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_key uuid NOT NULL,attempt_id uuid NOT NULL REFERENCES story_job_attempts(id) ON DELETE CASCADE,PRIMARY KEY(job_id,requested_by,request_key)
    )`);
    await r.query(`CREATE FUNCTION invalidate_voice_jobs() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.state<>'ready' OR NEW.revoked_at IS NOT NULL OR NEW.generation<>OLD.generation THEN
        UPDATE story_jobs SET state='invalidated',error_code='VOICE_REVOKED',updated_at=now()
          WHERE id IN (SELECT job_id FROM story_job_sentences WHERE voice_profile_id=NEW.id) AND state<>'invalidated';
        UPDATE story_job_sentences SET audio_url=NULL,expires_at=NULL WHERE voice_profile_id=NEW.id OR job_id IN
          (SELECT job_id FROM story_job_sentences WHERE voice_profile_id=NEW.id);
      END IF;RETURN NEW;END $$`);
    await r.query(
      'CREATE TRIGGER voice_job_invalidation AFTER UPDATE OF state,revoked_at,generation ON voice_profiles FOR EACH ROW EXECUTE FUNCTION invalidate_voice_jobs()',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TRIGGER voice_job_invalidation ON voice_profiles');
    await r.query('DROP FUNCTION invalidate_voice_jobs');
    await r.query(
      'DROP TABLE story_job_retries,story_job_requests,story_job_attempts,story_job_sentences,story_jobs',
    );
    await r.query(
      'ALTER TABLE voice_profiles DROP CONSTRAINT voice_family_unique',
    );
  }
}
