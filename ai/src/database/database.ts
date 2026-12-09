import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATABASE = Symbol('DATABASE');
export type Database = DatabaseSync;

export const IN_MEMORY = ':memory:';

/**
 * One entry per schema version, applied in order and never edited afterwards.
 * To change the schema, append a new entry.
 */
const MIGRATIONS: string[] = [
  `CREATE TABLE voices (
     voice_id          TEXT PRIMARY KEY,
     family_id         TEXT NOT NULL,
     request_key       TEXT NOT NULL,
     fingerprint       TEXT NOT NULL,
     status            TEXT NOT NULL CHECK (status IN ('pending','ready','failed','deleting','deleted')),
     provider          TEXT NOT NULL,
     provider_voice_id TEXT,
     error_code        TEXT,
     created_at        TEXT NOT NULL,
     updated_at        TEXT NOT NULL,
     UNIQUE (family_id, request_key)
   )`,
  `CREATE TABLE audio_cache (
     cache_key    TEXT PRIMARY KEY,
     voice_id     TEXT NOT NULL,
     file_name    TEXT NOT NULL,
     content_type TEXT NOT NULL,
     duration_ms  INTEGER NOT NULL,
     bytes        INTEGER NOT NULL,
     created_at   TEXT NOT NULL
   );
   CREATE INDEX audio_cache_voice ON audio_cache (voice_id)`,
  `CREATE TABLE story_jobs (
     job_id      TEXT PRIMARY KEY,
     family_id   TEXT NOT NULL,
     request_key TEXT NOT NULL,
     fingerprint TEXT NOT NULL,
     story_id    TEXT NOT NULL,
     created_at  TEXT NOT NULL,
     UNIQUE (family_id, request_key)
   );
   CREATE TABLE story_job_sentences (
     job_id      TEXT NOT NULL REFERENCES story_jobs (job_id),
     position    INTEGER NOT NULL,
     sentence_id TEXT NOT NULL,
     voice_id    TEXT NOT NULL,
     status      TEXT NOT NULL CHECK (status IN ('pending','completed','failed')),
     cache_key   TEXT,
     file_name   TEXT,
     duration_ms INTEGER,
     error_code  TEXT,
     PRIMARY KEY (job_id, sentence_id)
   )`,
  `CREATE TABLE short_stories (
     family_id   TEXT NOT NULL,
     request_key TEXT NOT NULL,
     fingerprint TEXT NOT NULL,
     sentences   TEXT NOT NULL,
     source      TEXT NOT NULL CHECK (source IN ('llm','template')),
     model       TEXT,
     template_id TEXT,
     reason      TEXT,
     created_at  TEXT NOT NULL,
     PRIMARY KEY (family_id, request_key)
   )`,
];

function migrate(db: DatabaseSync): void {
  const { user_version: current } = db.prepare('PRAGMA user_version').get() as {
    user_version: number;
  };
  if (current > MIGRATIONS.length) {
    throw new Error('database was created by a newer version of the service');
  }
  for (let version = current; version < MIGRATIONS.length; version += 1) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

/** Opens the database, creating the file and its tables when they are missing. */
export function openDatabase(path: string): DatabaseSync {
  if (path !== IN_MEMORY) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    if (path !== IN_MEMORY) db.exec('PRAGMA journal_mode = WAL');
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
