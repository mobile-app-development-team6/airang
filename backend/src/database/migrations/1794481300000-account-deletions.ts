import type { MigrationInterface, QueryRunner } from 'typeorm';
export class AccountDeletions1794481300000 implements MigrationInterface {
  async up(r: QueryRunner): Promise<void> {
    for (const [table, column] of [
      ['families', 'created_by'],
      ['media', 'uploaded_by'],
      ['voice_profiles', 'owner_id'],
    ]) {
      await r.query(
        `ALTER TABLE ${table} DROP CONSTRAINT ${table}_${column}_fkey, ALTER COLUMN ${column} DROP NOT NULL`,
      );
      await r.query(
        `ALTER TABLE ${table} ADD CONSTRAINT ${table}_${column}_fkey FOREIGN KEY(${column}) REFERENCES users(id) ON DELETE SET NULL`,
      );
    }
    await r.query(`CREATE TABLE account_deletions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),receipt_hash char(64) NOT NULL,
      state varchar(12) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','completed','failed')),error_code varchar(80),
      media_ids uuid[] NOT NULL,voice_ids uuid[] NOT NULL,family_ids uuid[] NOT NULL,
      token uuid,lease_until timestamptz,created_at timestamptz(3) NOT NULL DEFAULT now(),completed_at timestamptz(3)
    )`);
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TABLE account_deletions');
    for (const [table, column] of [
      ['families', 'created_by'],
      ['media', 'uploaded_by'],
      ['voice_profiles', 'owner_id'],
    ]) {
      await r.query(
        `ALTER TABLE ${table} DROP CONSTRAINT ${table}_${column}_fkey, ALTER COLUMN ${column} SET NOT NULL`,
      );
      await r.query(
        `ALTER TABLE ${table} ADD CONSTRAINT ${table}_${column}_fkey FOREIGN KEY(${column}) REFERENCES users(id)`,
      );
    }
  }
}
