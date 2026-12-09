import type { MigrationInterface, QueryRunner } from 'typeorm';
export class FamilyPlaceFavorites1794482100000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE family_place_favorites (
    family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
    content_id uuid NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
    created_by uuid REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(family_id,content_id))`);
  }
  async down(r: QueryRunner) {
    await r.query('DROP TABLE family_place_favorites');
  }
}
