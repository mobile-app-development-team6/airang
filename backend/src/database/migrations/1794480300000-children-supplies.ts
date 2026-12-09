import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ChildrenSupplies1794480300000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE children (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      nickname varchar(40) NOT NULL CHECK(length(trim(nickname))>0),birth_date date NOT NULL CHECK(birth_date>='1900-01-01'),
      creation_key uuid NOT NULL,creation_hash char(64) NOT NULL,deleted_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(family_id,creation_key),UNIQUE(id,family_id)
    )`);
    await runner.query(
      'CREATE INDEX children_family_idx ON children(family_id) WHERE deleted_at IS NULL',
    );
    await runner.query(`CREATE TABLE supplies (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
      name varchar(80) NOT NULL CHECK(length(trim(name))>0),name_key text GENERATED ALWAYS AS (lower(trim(name))) STORED,
      available boolean NOT NULL DEFAULT true,creation_key uuid NOT NULL,creation_hash char(64) NOT NULL,deleted_at timestamptz,
      UNIQUE(family_id,creation_key)
    )`);
    await runner.query(
      'CREATE UNIQUE INDEX supplies_family_name_idx ON supplies(family_id,name_key) WHERE deleted_at IS NULL',
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE supplies');
    await runner.query('DROP TABLE children');
  }
}
