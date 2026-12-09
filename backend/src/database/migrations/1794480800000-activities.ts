import type { MigrationInterface, QueryRunner } from 'typeorm';
export class Activities1794480800000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE activities (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      child_id uuid NOT NULL,author_id uuid REFERENCES users(id) ON DELETE SET NULL,content_id uuid REFERENCES catalog_items(id),
      kind varchar(10) NOT NULL CHECK(kind IN ('play','outing','story','memory')),title varchar(120) NOT NULL,
      child_name varchar(40) NOT NULL,author_name varchar(80) NOT NULL,child_age_months integer NOT NULL CHECK(child_age_months>=0),
      duration_seconds integer NOT NULL CHECK(duration_seconds BETWEEN 1 AND 86400),reaction varchar(20) NOT NULL CHECK(reaction IN ('즐거워요','괜찮아요','아쉬워요')),
      memo varchar(200) NOT NULL DEFAULT '',neighborhood varchar(80),happened_at timestamptz(3) NOT NULL DEFAULT now(),
      created_at timestamptz(3) NOT NULL DEFAULT now(),updated_at timestamptz(3) NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1 CHECK(version>0),
      creation_key uuid NOT NULL,creation_hash char(64) NOT NULL,deleted_at timestamptz,
      FOREIGN KEY(child_id,family_id) REFERENCES children(id,family_id),UNIQUE(family_id,author_id,creation_key),UNIQUE(id,family_id)
    )`);
    await runner.query(
      'CREATE INDEX activities_family_page_idx ON activities(family_id,happened_at DESC,id DESC) WHERE deleted_at IS NULL',
    );
    await runner.query(
      'CREATE INDEX activities_child_kind_idx ON activities(family_id,child_id,kind,happened_at) WHERE deleted_at IS NULL',
    );
    await runner.query(`CREATE TABLE activity_photos (
      activity_id uuid NOT NULL,family_id uuid NOT NULL,media_id uuid NOT NULL,position smallint NOT NULL,
      FOREIGN KEY(activity_id,family_id) REFERENCES activities(id,family_id) ON DELETE CASCADE,
      FOREIGN KEY(media_id,family_id) REFERENCES media(id,family_id) ON DELETE CASCADE,
      PRIMARY KEY(activity_id,media_id),UNIQUE(activity_id,position)
    )`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE activity_photos');
    await runner.query('DROP TABLE activities');
  }
}
