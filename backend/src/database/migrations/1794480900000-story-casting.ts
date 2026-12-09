import type { MigrationInterface, QueryRunner } from 'typeorm';
export class StoryCasting1794480900000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE story_roles (
      story_id uuid NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
      role_id varchar(64) NOT NULL CHECK(role_id~'^[A-Za-z0-9_-]{1,64}$'),name varchar(80) NOT NULL,
      PRIMARY KEY(story_id,role_id)
    )`);
    await runner.query(`CREATE TABLE story_sentences (
      story_id uuid NOT NULL,sentence_id varchar(64) NOT NULL CHECK(sentence_id~'^[A-Za-z0-9_-]{1,64}$'),
      role_id varchar(64) NOT NULL,position smallint NOT NULL CHECK(position BETWEEN 0 AND 499),text varchar(2000) NOT NULL CHECK(length(trim(text))>0),
      FOREIGN KEY(story_id,role_id) REFERENCES story_roles(story_id,role_id),PRIMARY KEY(story_id,sentence_id),UNIQUE(story_id,position)
    )`);
    await runner.query(
      `INSERT INTO story_roles(story_id,role_id,name) SELECT c.id,role->>'roleId',role->>'name' FROM catalog_items c CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.details->'roles')='array' THEN c.details->'roles' ELSE '[]'::jsonb END) role WHERE c.kind='story'`,
    );
    await runner.query(
      `INSERT INTO story_sentences(story_id,sentence_id,role_id,position,text) SELECT c.id,sentence->>'sentenceId',sentence->>'roleId',(ordinality-1)::smallint,sentence->>'text' FROM catalog_items c CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.details->'sentences')='array' THEN c.details->'sentences' ELSE '[]'::jsonb END) WITH ORDINALITY AS sentences(sentence,ordinality) WHERE c.kind='story'`,
    );
    await runner.query(`CREATE TABLE family_story_castings (
      family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,story_id uuid NOT NULL REFERENCES catalog_items(id),
      version integer NOT NULL CHECK(version>0),updated_at timestamptz(3) NOT NULL DEFAULT now(),PRIMARY KEY(family_id,story_id)
    )`);
    await runner.query(`CREATE TABLE story_casting_assignments (
      family_id uuid NOT NULL,story_id uuid NOT NULL,role_id varchar(64) NOT NULL,member_id uuid NOT NULL,
      FOREIGN KEY(family_id,story_id) REFERENCES family_story_castings(family_id,story_id) ON DELETE CASCADE,
      FOREIGN KEY(story_id,role_id) REFERENCES story_roles(story_id,role_id),
      FOREIGN KEY(family_id,member_id) REFERENCES family_members(family_id,user_id) ON DELETE CASCADE,
      PRIMARY KEY(family_id,story_id,role_id)
    )`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE story_casting_assignments');
    await runner.query('DROP TABLE family_story_castings');
    await runner.query('DROP TABLE story_sentences');
    await runner.query('DROP TABLE story_roles');
  }
}
