import type { MigrationInterface, QueryRunner } from 'typeorm';
export class AuthSessions1794480100000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE auth_sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      access_hash char(64) NOT NULL UNIQUE,
      refresh_hash char(64) NOT NULL UNIQUE,
      access_expires_at timestamptz NOT NULL,
      refresh_expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(
      'CREATE INDEX auth_sessions_user_idx ON auth_sessions(user_id)',
    );
    await runner.query(`CREATE TABLE consumed_refresh_tokens (
      token_hash char(64) PRIMARY KEY,
      session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
      consumed_at timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(
      'CREATE INDEX consumed_refresh_session_idx ON consumed_refresh_tokens(session_id)',
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE consumed_refresh_tokens');
    await runner.query('DROP TABLE auth_sessions');
  }
}
