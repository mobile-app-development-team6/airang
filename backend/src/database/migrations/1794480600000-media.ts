import type { MigrationInterface, QueryRunner } from 'typeorm';
export class Media1794480600000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE media (
    id uuid PRIMARY KEY,family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
    uploaded_by uuid NOT NULL REFERENCES users(id),purpose varchar(10) NOT NULL CHECK(purpose IN ('image','voice','recording')),
    content_type varchar(30) NOT NULL CHECK(content_type IN ('image/webp','audio/wav')),
    storage_key varchar(50) NOT NULL UNIQUE,bytes integer NOT NULL CHECK(bytes>0 AND bytes<=12582912),
    content_hash char(64) NOT NULL,creation_key uuid NOT NULL,state varchar(10) NOT NULL CHECK(state IN ('ready','deleting','deleted')),
    created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(family_id,uploaded_by,creation_key),UNIQUE(id,family_id)
  )`);
    await runner.query(
      'CREATE INDEX media_family_state_idx ON media(family_id,state)',
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE media');
  }
}
