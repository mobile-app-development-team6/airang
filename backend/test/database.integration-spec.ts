import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { databaseOptions } from '../src/database/database.options.js';
import { User } from '../src/database/entities/user.entity.js';

describe('PostgreSQL migrations and persistence', () => {
  let admin: Client;
  let source: DataSource;
  const schema = `test_${randomUUID().replaceAll('-', '')}`;

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url)
      throw new Error(
        'TEST_DATABASE_URL must explicitly point to a local test database',
      );
    const parsed = new URL(url);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) ||
      !parsed.pathname.endsWith('_test')
    ) {
      throw new Error(
        'Integration tests require a loopback database ending in _test',
      );
    }
    admin = new Client({ connectionString: url });
    await admin.connect();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    // search_path scopes raw migration SQL as well as the migration history table.
    const scoped = new URL(url);
    scoped.searchParams.set('options', `-c search_path=${schema}`);
    source = new DataSource({
      ...databaseOptions({ DATABASE_URL: scoped.toString() }),
      schema,
    });
    await source.initialize();
  });

  it('applies, reverts, reapplies and persists without leaking password hashes', async () => {
    expect(await source.runMigrations()).toHaveLength(source.migrations.length);
    expect(await source.runMigrations()).toHaveLength(0);
    for (let index = 0; index < source.migrations.length; index++)
      await source.undoLastMigration();
    expect(
      (
        await source.query('SELECT to_regclass($1) AS name', [
          `${schema}.users`,
        ])
      )[0].name,
    ).toBeNull();
    expect(await source.runMigrations()).toHaveLength(source.migrations.length);
    const repo = source.getRepository(User);
    const saved = await repo.save(
      repo.create({
        email: 'parent@example.test',
        passwordHash: 'test-hash',
        displayName: 'Parent',
      }),
    );
    expect(saved.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(
      (await repo.findOneByOrFail({ id: saved.id })).passwordHash,
    ).toBeUndefined();
    const duplicates = await Promise.allSettled([
      repo.insert({
        email: 'duplicate@example.test',
        passwordHash: 'hash',
        displayName: 'Parent',
      }),
      repo.insert({
        email: 'duplicate@example.test',
        passwordHash: 'hash',
        displayName: 'Parent',
      }),
    ]);
    expect(
      duplicates.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    await expect(
      repo.insert({
        email: 'UPPER@example.test',
        passwordHash: 'hash',
        displayName: 'Parent',
      }),
    ).rejects.toThrow();
    await expect(
      source.transaction(async (manager) => {
        await manager.insert(User, {
          email: 'rollback@example.test',
          passwordHash: 'hash',
          displayName: 'Parent',
        });
        throw new Error('Rollback');
      }),
    ).rejects.toThrow('Rollback');
    expect(await repo.countBy({ email: 'rollback@example.test' })).toBe(0);
    await expect(
      source.query(
        `INSERT INTO auth_sessions(user_id,access_hash,refresh_hash,access_expires_at,refresh_expires_at)
      VALUES ($1,$2,$3,now(),now())`,
        [randomUUID(), '1'.repeat(64), '2'.repeat(64)],
      ),
    ).rejects.toMatchObject({ code: '23503' });
    const [session] = await source.query(
      `INSERT INTO auth_sessions(user_id,access_hash,refresh_hash,access_expires_at,refresh_expires_at)
      VALUES ($1,$2,$3,now(),now()) RETURNING id`,
      [saved.id, '1'.repeat(64), '2'.repeat(64)],
    );
    await source.query(
      'INSERT INTO consumed_refresh_tokens(token_hash,session_id) VALUES ($1,$2)',
      ['3'.repeat(64), session.id],
    );
    await repo.delete(saved.id);
    expect(
      (
        await source.query('SELECT count(*)::int AS count FROM auth_sessions')
      )[0].count,
    ).toBe(0);
    expect(
      (
        await source.query(
          'SELECT count(*)::int AS count FROM consumed_refresh_tokens',
        )
      )[0].count,
    ).toBe(0);
  });

  afterAll(async () => {
    if (source?.isInitialized) await source.destroy();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });
});
