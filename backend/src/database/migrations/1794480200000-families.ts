import type { MigrationInterface, QueryRunner } from 'typeorm';
export class Families1794480200000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE families (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name varchar(80) NOT NULL CHECK(length(trim(name))>0),
      created_by uuid NOT NULL REFERENCES users(id), creation_key uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(created_by,creation_key)
    )`);
    await runner.query(`CREATE TABLE family_members (
      family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role varchar(10) NOT NULL CHECK(role IN ('owner','member')),
      joined_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(family_id,user_id)
    )`);
    await runner.query(
      'CREATE INDEX family_members_user_idx ON family_members(user_id)',
    );
    await runner.query(`CREATE TABLE family_invites (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      token_hash char(64) NOT NULL UNIQUE, creation_key uuid NOT NULL,
      created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL DEFAULT now()+interval '48 hours',
      used_by uuid REFERENCES users(id) ON DELETE SET NULL, used_at timestamptz, revoked_at timestamptz,
      UNIQUE(family_id,creation_key)
    )`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE family_invites');
    await runner.query('DROP TABLE family_members');
    await runner.query('DROP TABLE families');
  }
}
