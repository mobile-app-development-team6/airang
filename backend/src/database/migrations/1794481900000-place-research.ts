import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PlaceResearch1794481900000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE catalog_items
      ALTER COLUMN min_age_months DROP NOT NULL,
      ALTER COLUMN max_age_months DROP NOT NULL,
      ALTER COLUMN duration_minutes DROP NOT NULL,
      ADD CONSTRAINT catalog_age_pair CHECK ((min_age_months IS NULL) = (max_age_months IS NULL)),
      ADD CONSTRAINT catalog_known_requirements CHECK (kind='place' OR
        (min_age_months IS NOT NULL AND max_age_months IS NOT NULL AND duration_minutes IS NOT NULL))`);
    await runner.query(`CREATE TABLE place_research_imports (
      id uuid PRIMARY KEY, dataset_key varchar(80) NOT NULL,
      content_sha256 char(64) NOT NULL UNIQUE, checked_on date NOT NULL,
      payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
      imported_at timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(`CREATE TABLE place_research_records (
      id uuid PRIMARY KEY REFERENCES catalog_items(id),
      dataset_key varchar(80) NOT NULL, research_id varchar(80) NOT NULL,
      import_id uuid NOT NULL REFERENCES place_research_imports(id),
      review_required boolean NOT NULL, raw jsonb NOT NULL CHECK(jsonb_typeof(raw)='object'),
      UNIQUE(dataset_key,research_id)
    )`);
  }
  async down(runner: QueryRunner): Promise<void> {
    // A rollback must not discard imported research or invent missing ages/times.
    await runner.query(`DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM place_research_records) OR EXISTS(
        SELECT 1 FROM catalog_items WHERE min_age_months IS NULL OR max_age_months IS NULL OR duration_minutes IS NULL
      ) THEN RAISE EXCEPTION 'Export/resolve place research before reverting this migration'; END IF;
    END $$`);
    await runner.query('DROP TABLE place_research_records');
    await runner.query('DROP TABLE place_research_imports');
    await runner.query(`ALTER TABLE catalog_items
      DROP CONSTRAINT catalog_age_pair, DROP CONSTRAINT catalog_known_requirements,
      ALTER COLUMN min_age_months SET NOT NULL,
      ALTER COLUMN max_age_months SET NOT NULL,
      ALTER COLUMN duration_minutes SET NOT NULL`);
  }
}
