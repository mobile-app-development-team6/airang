import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ActivityParticipants1794482400000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`ALTER TABLE activities
      ADD COLUMN additional_child_ids uuid[] NOT NULL DEFAULT '{}',
      ADD COLUMN additional_child_names text[] NOT NULL DEFAULT '{}'`);
  }
  async down(r: QueryRunner) {
    await r.query(
      'ALTER TABLE activities DROP COLUMN additional_child_names, DROP COLUMN additional_child_ids',
    );
  }
}
