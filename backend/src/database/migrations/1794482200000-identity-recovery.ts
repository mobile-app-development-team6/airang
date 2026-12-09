import type { MigrationInterface, QueryRunner } from 'typeorm';
export class IdentityRecovery1794482200000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(
      'ALTER TABLE users ADD COLUMN password_enabled boolean NOT NULL DEFAULT true',
    );
    await r.query(
      'CREATE TABLE google_identities(user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,subject varchar(255) NOT NULL UNIQUE,created_at timestamptz NOT NULL DEFAULT now())',
    );
    await r.query(
      "CREATE TABLE google_challenges(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),nonce_hash char(64) NOT NULL,expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',consumed_at timestamptz)",
    );
    await r.query(
      "CREATE TABLE password_resets(token_hash char(64) PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',consumed_at timestamptz)",
    );
    await r.query(
      'CREATE INDEX password_reset_user_idx ON password_resets(user_id)',
    );
    await r.query(
      'CREATE TABLE password_reset_requests(email_hash char(64) PRIMARY KEY,requested_at timestamptz NOT NULL DEFAULT now())',
    );
    await r.query(
      'CREATE TABLE user_policy_consents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,policy_id varchar(40) NOT NULL,version varchar(80) NOT NULL,accepted boolean NOT NULL,document_url text NOT NULL,recorded_at timestamptz NOT NULL DEFAULT now())',
    );
    await r.query(
      'CREATE INDEX user_consent_idx ON user_policy_consents(user_id,recorded_at,id)',
    );
  }
  async down(r: QueryRunner) {
    await r.query(
      'DROP TABLE user_policy_consents,password_reset_requests,password_resets,google_challenges,google_identities',
    );
    await r.query('ALTER TABLE users DROP COLUMN password_enabled');
  }
}
