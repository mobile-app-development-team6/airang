import type { MigrationInterface, QueryRunner } from 'typeorm';
export class StoryPlayback1794481200000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE TABLE story_reading_sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      child_id uuid NOT NULL,story_id uuid NOT NULL REFERENCES catalog_items(id),user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      creation_key uuid NOT NULL,story_hash char(64) NOT NULL,position integer NOT NULL DEFAULT 0 CHECK(position>=0),
      elapsed_seconds integer NOT NULL DEFAULT 0 CHECK(elapsed_seconds BETWEEN 0 AND 86400),version integer NOT NULL DEFAULT 1,
      activity_id uuid REFERENCES activities(id) ON DELETE SET NULL,completion_hash char(64),completed_at timestamptz(3),
      created_at timestamptz(3) NOT NULL DEFAULT now(),updated_at timestamptz(3) NOT NULL DEFAULT now(),
      FOREIGN KEY(child_id,family_id) REFERENCES children(id,family_id),UNIQUE(family_id,user_id,creation_key)
    )`);
    await r.query(`CREATE TABLE story_progress_requests (
      session_id uuid NOT NULL REFERENCES story_reading_sessions(id) ON DELETE CASCADE,request_key uuid NOT NULL,request_hash char(64) NOT NULL,PRIMARY KEY(session_id,request_key)
    )`);
    await r.query(`CREATE TABLE story_recordings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      story_id uuid NOT NULL REFERENCES catalog_items(id),sentence_id varchar(64) NOT NULL,text_hash char(64) NOT NULL,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,media_id uuid NOT NULL,creation_key uuid NOT NULL,
      consented_at timestamptz(3) NOT NULL DEFAULT now(),deleted_at timestamptz(3),
      FOREIGN KEY(media_id,family_id) REFERENCES media(id,family_id),UNIQUE(family_id,user_id,creation_key)
    )`);
    await r.query(
      'CREATE INDEX story_recordings_list_idx ON story_recordings(family_id,story_id) WHERE deleted_at IS NULL',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query(
      'DROP TABLE story_recordings,story_progress_requests,story_reading_sessions',
    );
  }
}
