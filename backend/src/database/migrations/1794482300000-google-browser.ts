import type { MigrationInterface, QueryRunner } from 'typeorm';
export class GoogleBrowser1794482300000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE google_browser_attempts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),state_hash char(64) NOT NULL UNIQUE,
      nonce_hash char(64) NOT NULL,code_challenge varchar(43) NOT NULL,app_state varchar(43) NOT NULL,
      purpose varchar(10) NOT NULL CHECK(purpose IN ('login','link','delete')),
      user_id uuid REFERENCES users(id) ON DELETE CASCADE,session_id uuid REFERENCES auth_sessions(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
      callback_consumed_at timestamptz,handoff_hash char(64) UNIQUE,handoff_expires_at timestamptz,handoff_consumed_at timestamptz,
      google_subject varchar(255),google_email varchar(254),google_name varchar(80),
      CHECK((purpose='login' AND user_id IS NULL AND session_id IS NULL) OR (purpose<>'login' AND user_id IS NOT NULL AND session_id IS NOT NULL))
    )`);
    await r.query(
      'CREATE INDEX google_browser_expiry_idx ON google_browser_attempts(expires_at)',
    );
    await r.query(`CREATE TABLE google_browser_reauth (
      token_hash char(64) PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
      purpose varchar(10) NOT NULL CHECK(purpose IN ('link','delete')),
      google_subject varchar(255) NOT NULL,google_email varchar(254) NOT NULL,google_name varchar(80) NOT NULL,
      expires_at timestamptz NOT NULL DEFAULT now()+interval '2 minutes',consumed_at timestamptz
    )`);
    await r.query(
      'CREATE INDEX google_browser_reauth_expiry_idx ON google_browser_reauth(expires_at)',
    );
  }
  async down(r: QueryRunner) {
    await r.query('DROP TABLE google_browser_reauth,google_browser_attempts');
  }
}
