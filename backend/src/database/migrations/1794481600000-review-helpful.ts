import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ReviewHelpful1794481600000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    await r.query(
      `CREATE TABLE review_helpful(review_id uuid NOT NULL REFERENCES public_reviews(id) ON DELETE CASCADE,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at timestamptz(3) NOT NULL DEFAULT now(),PRIMARY KEY(review_id,user_id))`,
    );
    await r.query(
      'CREATE INDEX review_helpful_user_idx ON review_helpful(user_id)',
    );
    await r.query(
      'CREATE INDEX review_author_page_idx ON public_reviews(author_id,created_at DESC,id DESC)',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TABLE review_helpful');
    await r.query('DROP INDEX review_author_page_idx');
  }
}
