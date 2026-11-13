import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IN_MEMORY, openDatabase } from './database.js';

describe('openDatabase', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'airang-ai-db-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const version = (db: ReturnType<typeof openDatabase>) =>
    (db.prepare('PRAGMA user_version').get() as { user_version: number })
      .user_version;

  it('creates the tables in memory', () => {
    const db = openDatabase(IN_MEMORY);
    expect(db.prepare('SELECT count(*) AS n FROM voices').get()).toEqual({
      n: 0,
    });
    expect(version(db)).toBe(1);
    db.close();
  });

  it('creates missing folders for a file database', () => {
    const path = join(directory, 'nested', 'deeper', 'ai.sqlite');
    openDatabase(path).close();
    expect(existsSync(path)).toBe(true);
  });

  it('keeps data and does not migrate twice when reopened', () => {
    const path = join(directory, 'ai.sqlite');
    const first = openDatabase(path);
    first
      .prepare(
        `INSERT INTO voices VALUES ('v_1','family','key','print','ready','mock','mock_1',NULL,'t','t')`,
      )
      .run();
    first.close();

    const second = openDatabase(path);
    expect(second.prepare('SELECT voice_id FROM voices').all()).toEqual([
      { voice_id: 'v_1' },
    ]);
    expect(version(second)).toBe(1);
    second.close();
  });

  it('refuses a database made by a newer version', () => {
    const path = join(directory, 'ai.sqlite');
    const db = openDatabase(path);
    db.exec('PRAGMA user_version = 99');
    db.close();
    expect(() => openDatabase(path)).toThrow('newer version');
  });

  it('allows one voice per family and request key', () => {
    const db = openDatabase(IN_MEMORY);
    const insert = db.prepare(
      `INSERT INTO voices VALUES (?, ?, 'key', 'print', 'ready', 'mock', NULL, NULL, 't', 't')`,
    );
    insert.run('v_1', 'family-a');
    insert.run('v_2', 'family-b');
    expect(() => insert.run('v_3', 'family-a')).toThrow();
    db.close();
  });

  it('rejects a status it does not know', () => {
    const db = openDatabase(IN_MEMORY);
    expect(() =>
      db
        .prepare(
          `INSERT INTO voices VALUES ('v_1','family','key','print','done','mock',NULL,NULL,'t','t')`,
        )
        .run(),
    ).toThrow();
    db.close();
  });
});
