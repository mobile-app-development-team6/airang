import type { MigrationInterface, QueryRunner } from 'typeorm';
export class VoiceProfiles1794481000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE voice_profiles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      owner_id uuid NOT NULL REFERENCES users(id),sample_media_id uuid NOT NULL,creation_key uuid NOT NULL,creation_hash char(64) NOT NULL,
      adapter_mode varchar(8) NOT NULL CHECK(adapter_mode IN ('mock','http')),external_id varchar(128),
      state varchar(20) NOT NULL CHECK(state IN ('registering','pending','ready','failed','deletion_pending','deletion_failed','deleted')),
      error_code varchar(80),consented_at timestamptz(3) NOT NULL DEFAULT now(),revoked_at timestamptz(3),generation integer NOT NULL DEFAULT 1,
      registration_token uuid NOT NULL,deletion_token uuid,deletion_started_at timestamptz,
      created_at timestamptz(3) NOT NULL DEFAULT now(),updated_at timestamptz(3) NOT NULL DEFAULT now(),
      FOREIGN KEY(sample_media_id,family_id) REFERENCES media(id,family_id),UNIQUE(family_id,owner_id,creation_key)
    )`);
    await runner.query(
      "CREATE UNIQUE INDEX voice_owner_active_idx ON voice_profiles(family_id,owner_id) WHERE state<>'deleted'",
    );
    await runner.query(
      'CREATE INDEX voice_deletion_idx ON voice_profiles(state)',
    );
    await runner.query(`CREATE FUNCTION revoke_member_voices() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      UPDATE voice_profiles SET state='deletion_pending',revoked_at=coalesce(revoked_at,now()),generation=generation+1,updated_at=now()
      WHERE family_id=OLD.family_id AND owner_id=OLD.user_id AND state NOT IN ('deleted','deletion_pending','deletion_failed');RETURN OLD;END $$`);
    await runner.query(
      'CREATE TRIGGER family_member_voice_revoke AFTER DELETE ON family_members FOR EACH ROW EXECUTE FUNCTION revoke_member_voices()',
    );
    await runner.query(`CREATE FUNCTION revoke_sample_voices() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.state<>'ready' AND OLD.state='ready' THEN UPDATE voice_profiles SET state='deletion_pending',revoked_at=coalesce(revoked_at,now()),generation=generation+1,updated_at=now()
      WHERE sample_media_id=NEW.id AND state NOT IN ('deleted','deletion_pending','deletion_failed');END IF;RETURN NEW;END $$`);
    await runner.query(
      'CREATE TRIGGER sample_voice_revoke AFTER UPDATE OF state ON media FOR EACH ROW EXECUTE FUNCTION revoke_sample_voices()',
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TRIGGER sample_voice_revoke ON media');
    await runner.query('DROP FUNCTION revoke_sample_voices');
    await runner.query(
      'DROP TRIGGER family_member_voice_revoke ON family_members',
    );
    await runner.query('DROP FUNCTION revoke_member_voices');
    await runner.query('DROP TABLE voice_profiles');
  }
}
