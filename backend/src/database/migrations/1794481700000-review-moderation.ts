import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ReviewModeration1794481700000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    await r.query(
      `CREATE TABLE community_admins(user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,created_at timestamptz(3) NOT NULL DEFAULT now())`,
    );
    await r.query(`CREATE TABLE review_reports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),review_id uuid NOT NULL REFERENCES public_reviews(id) ON DELETE CASCADE,
      reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,reason varchar(12) NOT NULL CHECK(reason IN ('spam','privacy','abuse','unsafe','other')),details varchar(500) NOT NULL DEFAULT '',request_hash char(64) NOT NULL,
      state varchar(10) NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved','dismissed')),resolution_note varchar(500),version integer NOT NULL DEFAULT 1,
      created_at timestamptz(3) NOT NULL DEFAULT now(),updated_at timestamptz(3) NOT NULL DEFAULT now(),UNIQUE(review_id,reporter_id))`);
    await r.query(
      'CREATE INDEX report_page_idx ON review_reports(created_at DESC,id DESC)',
    );
    await r.query(`CREATE TABLE review_moderation_audit(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),review_id uuid REFERENCES public_reviews(id) ON DELETE SET NULL,
      report_id uuid REFERENCES review_reports(id) ON DELETE SET NULL,actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
      action varchar(16) NOT NULL CHECK(action IN ('hide','restore','resolve_report','dismiss_report')),reason varchar(500) NOT NULL,
      previous_state varchar(12) NOT NULL,new_state varchar(12) NOT NULL,created_at timestamptz(3) NOT NULL DEFAULT now())`);
    await r.query(
      'CREATE INDEX moderation_review_idx ON review_moderation_audit(review_id,created_at DESC,id DESC)',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query(
      'DROP TABLE review_moderation_audit,review_reports,community_admins',
    );
  }
}
