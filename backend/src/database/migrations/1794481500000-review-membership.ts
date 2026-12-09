import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ReviewMembership1794481500000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE FUNCTION withdraw_member_reviews() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      UPDATE public_reviews SET state='withdrawn',title='',body='',neighborhood='',version=version+1,updated_at=now()
      WHERE family_id=OLD.family_id AND author_id=OLD.user_id AND state<>'deleted';RETURN OLD;END $$`);
    await r.query(
      'CREATE TRIGGER member_review_withdraw BEFORE DELETE ON family_members FOR EACH ROW EXECUTE FUNCTION withdraw_member_reviews()',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TRIGGER member_review_withdraw ON family_members');
    await r.query('DROP FUNCTION withdraw_member_reviews');
  }
}
