import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialUsers1794480000000 implements MigrationInterface {
  name = 'InitialUsers1794480000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email varchar(254) NOT NULL UNIQUE CHECK (email = lower(trim(email))),
      password_hash text NOT NULL,
      display_name varchar(80) NOT NULL CHECK (length(trim(display_name)) > 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE users');
  }
}
