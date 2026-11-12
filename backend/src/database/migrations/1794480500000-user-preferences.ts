import type { MigrationInterface, QueryRunner } from 'typeorm';
export class UserPreferences1794480500000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE user_settings (
      user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      notifications_enabled boolean NOT NULL DEFAULT true,weekly_report_enabled boolean NOT NULL DEFAULT true,
      locale varchar(2) NOT NULL DEFAULT 'ko' CHECK(locale IN ('ko','en'))
    )`);
    await runner.query(`CREATE TABLE user_favorites (
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content_id uuid NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,content_id)
    )`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE user_favorites');
    await runner.query('DROP TABLE user_settings');
  }
}
