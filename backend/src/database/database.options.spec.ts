import { databaseOptions } from './database.options.js';
import { readFileSync } from 'node:fs';

describe('database options', () => {
  it('verifies provider TLS with the configured public CA and fails on a missing certificate', () => {
    const config = {
      DATABASE_URL: 'postgres://localhost/db',
      NODE_ENV: 'production',
      DATABASE_SSL: 'true',
      DATABASE_CA_FILE: 'certs/supabase-prod-ca-2021.crt',
    };
    expect(databaseOptions(config).ssl).toEqual({
      rejectUnauthorized: true,
      ca: readFileSync(config.DATABASE_CA_FILE, 'utf8'),
    });
    expect(() =>
      databaseOptions({ ...config, DATABASE_CA_FILE: 'certs/missing.crt' }),
    ).toThrow();
  });
  it('requires an explicit PostgreSQL database and safe TLS policy', () => {
    for (const url of [
      undefined,
      '',
      'bad',
      'mysql://localhost/db',
      'postgres://localhost/',
      'postgres://localhost/db?sslmode=disable',
    ]) {
      expect(() => databaseOptions({ DATABASE_URL: url })).toThrow();
    }
    expect(() =>
      databaseOptions({
        DATABASE_URL: 'postgres://localhost/db',
        DATABASE_SSL: 'maybe',
      }),
    ).toThrow();
    expect(() =>
      databaseOptions({
        DATABASE_URL: 'postgres://localhost/db',
        NODE_ENV: 'production',
      }),
    ).toThrow();
    expect(
      databaseOptions({
        DATABASE_URL: 'postgres://localhost/db',
        NODE_ENV: 'production',
        DATABASE_SSL: 'true',
      }),
    ).toMatchObject({
      synchronize: false,
      migrationsRun: false,
      logging: false,
      ssl: { rejectUnauthorized: true },
    });
  });
});
