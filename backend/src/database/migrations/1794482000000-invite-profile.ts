import type { MigrationInterface, QueryRunner } from 'typeorm';
export class InviteProfile1794482000000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(
      "ALTER TABLE family_invites ADD COLUMN role varchar(6) NOT NULL DEFAULT 'member' CHECK(role IN ('owner','member'))",
    );
    await r.query(
      'ALTER TABLE users ADD COLUMN address_as varchar(20), ADD COLUMN neighborhood varchar(80)',
    );
  }
  async down(r: QueryRunner) {
    await r.query(
      'ALTER TABLE users DROP COLUMN neighborhood, DROP COLUMN address_as',
    );
    await r.query('ALTER TABLE family_invites DROP COLUMN role');
  }
}
