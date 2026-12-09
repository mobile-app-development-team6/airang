import type { MigrationInterface, QueryRunner } from 'typeorm';
export class PublicReviews1794481400000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE TABLE public_reviews (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      source_activity_id uuid,author_id uuid REFERENCES users(id) ON DELETE SET NULL,creation_key uuid NOT NULL,creation_hash char(64) NOT NULL,
      title varchar(120) NOT NULL DEFAULT '',body varchar(1000) NOT NULL DEFAULT '',neighborhood varchar(80) NOT NULL DEFAULT '',
      age_band varchar(3) NOT NULL CHECK(age_band IN ('0-2','3-5','6-8','9+')),
      state varchar(12) NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','published','withdrawn','hidden','deleted')),
      consented_at timestamptz(3),image_consented_at timestamptz(3),published_at timestamptz(3),
      version integer NOT NULL DEFAULT 1 CHECK(version>0),created_at timestamptz(3) NOT NULL DEFAULT now(),updated_at timestamptz(3) NOT NULL DEFAULT now(),
      FOREIGN KEY(source_activity_id,family_id) REFERENCES activities(id,family_id) ON DELETE SET NULL(source_activity_id),
      UNIQUE(family_id,author_id,creation_key),UNIQUE(id,family_id),
      CHECK(state<>'published' OR(length(trim(title))>0 AND length(trim(body))>0 AND author_id IS NOT NULL AND source_activity_id IS NOT NULL AND consented_at IS NOT NULL AND published_at IS NOT NULL))
    )`);
    await r.query(
      "CREATE UNIQUE INDEX public_review_source_idx ON public_reviews(author_id,source_activity_id) WHERE state IN ('draft','published','hidden')",
    );
    await r.query(
      "CREATE INDEX public_review_feed_idx ON public_reviews(published_at DESC,id DESC) WHERE state='published'",
    );
    await r.query(`CREATE TABLE public_review_images (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),review_id uuid NOT NULL,family_id uuid NOT NULL,source_media_id uuid,
      position smallint NOT NULL CHECK(position BETWEEN 0 AND 4),state varchar(10) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready','deleting','deleted')),
      storage_key varchar(50),bytes integer,created_at timestamptz(3) NOT NULL DEFAULT now(),
      FOREIGN KEY(review_id,family_id) REFERENCES public_reviews(id,family_id) ON DELETE CASCADE,
      FOREIGN KEY(source_media_id,family_id) REFERENCES media(id,family_id) ON DELETE SET NULL(source_media_id),UNIQUE(review_id,position),UNIQUE(review_id,source_media_id),
      CHECK(state<>'ready' OR(storage_key IS NOT NULL AND bytes BETWEEN 1 AND 10485760))
    )`);
    await r.query(`CREATE FUNCTION withdraw_private_reviews() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_TABLE_NAME='users' THEN UPDATE public_reviews SET state='withdrawn',title='',body='',neighborhood='',version=version+1 WHERE author_id=OLD.id AND state<>'deleted';
      ELSIF TG_TABLE_NAME='activities' THEN
        IF TG_OP='DELETE' OR NEW.deleted_at IS NOT NULL THEN UPDATE public_reviews SET state='withdrawn',title='',body='',neighborhood='',version=version+1 WHERE source_activity_id=OLD.id AND state<>'deleted';END IF;
      ELSE
        IF TG_OP='DELETE' OR NEW.state<>'ready' THEN UPDATE public_reviews SET state='withdrawn',title='',body='',neighborhood='',version=version+1 WHERE id IN(SELECT review_id FROM public_review_images WHERE source_media_id=OLD.id) AND state<>'deleted';END IF;
      END IF;IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;END $$`);
    await r.query(
      'CREATE TRIGGER user_review_withdraw BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION withdraw_private_reviews()',
    );
    await r.query(
      'CREATE TRIGGER activity_review_withdraw BEFORE DELETE OR UPDATE OF deleted_at ON activities FOR EACH ROW EXECUTE FUNCTION withdraw_private_reviews()',
    );
    await r.query(
      'CREATE TRIGGER media_review_withdraw BEFORE DELETE OR UPDATE OF state ON media FOR EACH ROW EXECUTE FUNCTION withdraw_private_reviews()',
    );
    await r.query(`CREATE FUNCTION withdraw_review_images() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.state IN ('withdrawn','deleted') THEN UPDATE public_review_images SET state='deleting' WHERE review_id=NEW.id AND state<>'deleted';END IF;RETURN NEW;END $$`);
    await r.query(
      'CREATE TRIGGER review_images_withdraw AFTER UPDATE OF state ON public_reviews FOR EACH ROW EXECUTE FUNCTION withdraw_review_images()',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TRIGGER review_images_withdraw ON public_reviews');
    await r.query('DROP FUNCTION withdraw_review_images');
    await r.query('DROP TRIGGER user_review_withdraw ON users');
    await r.query('DROP TRIGGER activity_review_withdraw ON activities');
    await r.query('DROP TRIGGER media_review_withdraw ON media');
    await r.query('DROP FUNCTION withdraw_private_reviews');
    await r.query('DROP TABLE public_review_images,public_reviews');
  }
}
