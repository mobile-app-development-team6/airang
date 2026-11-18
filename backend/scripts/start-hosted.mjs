// Render Free has no pre-deploy command or one-off shell. Run migrations before listening.
// PostgreSQL advisory locking serializes concurrent starts using the same database.
import 'dotenv/config';
import { Client } from 'pg';
import { spawn } from 'node:child_process';
import { databaseOptions } from '../dist/database/database.options.js';

if (
  process.env.MEDIA_STORAGE !== 'supabase' ||
  process.env.DATABASE_SSL !== 'true'
)
  throw new Error(
    'Hosted startup requires private Supabase storage and database TLS',
  );
const url = new URL(process.env.DATABASE_URL ?? '');
if (
  [...url.searchParams.keys()].some((key) =>
    key.toLowerCase().startsWith('ssl'),
  )
)
  throw new Error('Use DATABASE_SSL rather than SSL URL parameters');
const client = new Client({
  connectionString: url.toString(),
  ssl: databaseOptions(process.env).ssl,
  connectionTimeoutMillis: 10000,
});
const run = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) =>
      code === 0
        ? resolve()
        : reject(new Error(`Startup task failed (${code ?? signal})`)),
    );
  });
await client.connect();
try {
  await client.query("SET statement_timeout = '90s'");
  await client.query('SELECT pg_advisory_lock(1794480000, 93)');
  await run([
    'node_modules/typeorm/cli.js',
    'migration:run',
    '-d',
    'dist/database/data-source.js',
  ]);
  // User-approved real research snapshot; checksum makes restarts replay-safe.
  await run(['dist/content/import-places.js']);
  // This database is dedicated to AIRANG. Browser/mobile clients use Nest auth,
  // never Supabase Data API grants. Keep new and existing app tables inaccessible.
  const { rows } = await client.query(
    "SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')",
  );
  for (const { rolname } of rows) {
    // rolname comes only from the fixed allowlist above.
    await client.query(
      `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${rolname}"`,
    );
    await client.query(
      `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM "${rolname}"`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM "${rolname}"`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM "${rolname}"`,
    );
  }
} finally {
  await client.end();
}
// Import instead of spawning so Render signals go directly to the Nest process.
await import('../dist/main.js');
