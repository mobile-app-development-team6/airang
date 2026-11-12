import { databaseOptions } from './database.options.js';

describe('database options', () => {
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
