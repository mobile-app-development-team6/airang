import type { MigrationInterface, QueryRunner } from 'typeorm';
export class PlayRecommendations1794480700000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE play_recommendations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      child_id uuid NOT NULL,requested_by uuid NOT NULL REFERENCES users(id),creation_key uuid NOT NULL,
      request_hash char(64) NOT NULL,conditions jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY(child_id,family_id) REFERENCES children(id,family_id),UNIQUE(family_id,requested_by,creation_key)
    )`);
    await runner.query(
      'CREATE INDEX recommendations_history_idx ON play_recommendations(family_id,child_id,created_at)',
    );
    await runner.query(`CREATE TABLE play_recommendation_items (
      recommendation_id uuid NOT NULL REFERENCES play_recommendations(id) ON DELETE CASCADE,
      content_id uuid NOT NULL REFERENCES catalog_items(id),position smallint NOT NULL,score integer NOT NULL,reasons jsonb NOT NULL,
      PRIMARY KEY(recommendation_id,content_id),UNIQUE(recommendation_id,position)
    )`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE play_recommendation_items');
    await runner.query('DROP TABLE play_recommendations');
  }
}
