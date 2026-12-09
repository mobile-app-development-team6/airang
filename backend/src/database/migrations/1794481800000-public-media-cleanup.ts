import type { MigrationInterface, QueryRunner } from 'typeorm';
export class PublicMediaCleanup1794481800000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE FUNCTION unlink_public_author() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      UPDATE public_reviews SET author_id=NULL,state=CASE WHEN state='deleted' THEN state ELSE 'withdrawn' END,title='',body='',neighborhood='',version=version+1,updated_at=now() WHERE author_id=OLD.id;
      RETURN OLD;END $$`);
    await r.query(
      'CREATE TRIGGER aaa_public_author_unlink BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION unlink_public_author()',
    );
    await r.query(`CREATE TABLE public_media_deletions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),storage_key varchar(50) NOT NULL UNIQUE,
      state varchar(8) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','deleted')),token uuid,lease_until timestamptz,
      attempts integer NOT NULL DEFAULT 0,error_code varchar(80),created_at timestamptz(3) NOT NULL DEFAULT now(),deleted_at timestamptz(3))`);
    await r.query(`CREATE FUNCTION queue_public_media_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP='DELETE' THEN
        IF OLD.storage_key IS NOT NULL THEN INSERT INTO public_media_deletions(storage_key) VALUES(OLD.storage_key) ON CONFLICT DO NOTHING;END IF;RETURN OLD;
      ELSIF NEW.state='deleting' THEN
        IF NEW.storage_key IS NULL THEN NEW.state='deleted';ELSE INSERT INTO public_media_deletions(storage_key) VALUES(NEW.storage_key) ON CONFLICT DO NOTHING;END IF;
      END IF;RETURN NEW;END $$`);
    await r.query(
      'CREATE TRIGGER public_media_delete_queue BEFORE DELETE OR UPDATE OF state ON public_review_images FOR EACH ROW EXECUTE FUNCTION queue_public_media_delete()',
    );
    await r.query(
      "INSERT INTO public_media_deletions(storage_key) SELECT storage_key FROM public_review_images WHERE state='deleting' AND storage_key IS NOT NULL ON CONFLICT DO NOTHING",
    );
    await r.query(
      "UPDATE public_review_images SET state='deleted' WHERE state='deleting' AND storage_key IS NULL",
    );
    await r.query(
      "ALTER TABLE account_deletions ADD public_keys text[] NOT NULL DEFAULT '{}'",
    );
    await r.query(`CREATE FUNCTION erase_community_subject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      UPDATE review_moderation_audit SET reason='계정 탈퇴로 상세 제거' WHERE actor_id=OLD.id OR report_id IN(SELECT id FROM review_reports WHERE reporter_id=OLD.id);
      UPDATE review_reports SET details='',resolution_note=NULL WHERE reporter_id=OLD.id;RETURN OLD;END $$`);
    await r.query(
      'CREATE TRIGGER user_community_erasure BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION erase_community_subject()',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TRIGGER aaa_public_author_unlink ON users');
    await r.query('DROP FUNCTION unlink_public_author');
    await r.query('DROP TRIGGER user_community_erasure ON users');
    await r.query('DROP FUNCTION erase_community_subject');
    await r.query('ALTER TABLE account_deletions DROP COLUMN public_keys');
    await r.query(
      'DROP TRIGGER public_media_delete_queue ON public_review_images',
    );
    await r.query('DROP FUNCTION queue_public_media_delete');
    await r.query('DROP TABLE public_media_deletions');
  }
}
