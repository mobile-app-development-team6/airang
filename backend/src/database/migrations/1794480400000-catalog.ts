import type { MigrationInterface, QueryRunner } from 'typeorm';
export class Catalog1794480400000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE catalog_items (
      id uuid PRIMARY KEY,kind varchar(10) NOT NULL CHECK(kind IN ('play','story','place')),
      title varchar(120) NOT NULL CHECK(length(trim(title))>0),description text NOT NULL,
      min_age_months smallint NOT NULL CHECK(min_age_months BETWEEN 0 AND 216),
      max_age_months smallint NOT NULL CHECK(max_age_months BETWEEN min_age_months AND 216),
      duration_minutes smallint NOT NULL CHECK(duration_minutes BETWEEN 1 AND 240),
      required_supplies text[] NOT NULL DEFAULT '{}',neighborhood varchar(80),
      details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
      source varchar(120) NOT NULL,development_only boolean NOT NULL DEFAULT true,
      published boolean NOT NULL DEFAULT false,updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(
      'CREATE INDEX catalog_kind_page_idx ON catalog_items(kind,id) WHERE published=true',
    );
    await runner.query(
      "CREATE INDEX catalog_place_neighborhood_idx ON catalog_items(neighborhood) WHERE kind='place' AND published=true",
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE catalog_items');
  }
}
