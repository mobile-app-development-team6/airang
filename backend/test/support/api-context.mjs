import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { validateEnvironment } from '../../dist/config/env.validation.js';
import { configureApi } from '../../dist/configure-api.js';
import request from 'supertest';
import { databaseOptions } from '../../dist/database/database.options.js';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
import { AI_ADAPTER } from '../../dist/ai/ai.contract.js';

export async function createApiContext(prefix = 'api', options = {}) {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error('TEST_DATABASE_URL is required');
  const url = new URL(value);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.pathname.endsWith('_test')
  )
    throw new Error('Only local _test databases allowed');
  const schema = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const dataRoot = fileURLToPath(new URL('../../.data/', import.meta.url));
  const mediaRoot = resolve(dataRoot, schema);
  const admin = new Client({ connectionString: value });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  let source, app;
  async function close() {
    await app?.close();
    if (source?.isInitialized) await source.destroy();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
    if (!mediaRoot.startsWith(resolve(dataRoot) + sep))
      throw new Error('Unsafe test cleanup path');
    await rm(mediaRoot, { recursive: true, force: true });
  }
  try {
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.toString();
    process.env.NODE_ENV = 'test';
    process.env.AI_ADAPTER = options.aiMode ?? 'disabled';
    process.env.MEDIA_ROOT = `.data/${schema}`;
    process.env.MEDIA_STORAGE = 'local';
    process.env.PUBLIC_SHARING_ENABLED =
      options.publicSharing === true ? 'true' : 'false';
    source = new DataSource({ ...databaseOptions(process.env), schema });
    await source.initialize();
    await source.runMigrations();
    const { AppModule } = await import('../../dist/app.module.js');
    const builder = Test.createTestingModule({
      imports: [AppModule],
    });
    const config = new ConfigService(
      validateEnvironment({ ...process.env, ...options.config }),
    );
    config.skipProcessEnv = true;
    builder.overrideProvider(ConfigService).useValue(config);
    if (options.aiAdapter)
      builder.overrideProvider(AI_ADAPTER).useValue(options.aiAdapter);
    if (options.transitProvider)
      builder
        .overrideProvider(
          (await import('../../dist/transit/transit.types.js'))
            .TRANSIT_PROVIDER,
        )
        .useValue(options.transitProvider);
    if (options.googleIdentity)
      builder
        .overrideProvider(
          (await import('../../dist/auth/google.identity.js')).GOOGLE_IDENTITY,
        )
        .useValue(options.googleIdentity);
    if (options.googleBrowserOAuth)
      builder
        .overrideProvider(
          (await import('../../dist/auth/google-browser.oauth.js'))
            .GOOGLE_BROWSER_OAUTH,
        )
        .useValue(options.googleBrowserOAuth);
    if (options.resetMailer)
      builder
        .overrideProvider(
          (await import('../../dist/auth/reset.mailer.js')).RESET_MAILER,
        )
        .useValue(options.resetMailer);
    const module = await builder.compile();
    app = module.createNestApplication();
    const swagger = configureApi(app);
    // One listening socket for the whole file. Left unbound, supertest binds a
    // new ephemeral port for every request, and a busy machine then fails
    // unrelated tests with ENOBUFS or ECONNRESET.
    await app.listen(0, '127.0.0.1');
    const http = app.getHttpServer();
    // Outlive the client's idle sockets, so a reused one is never half closed.
    http.keepAliveTimeout = 60000;
    return {
      app,
      http,
      source,
      mediaRoot,
      swagger,
      close,
      async user(name) {
        const policyDocuments = JSON.parse(
          String(options.config?.AUTH_POLICY_DOCUMENTS || '[]'),
        );
        const response = await request(http)
          .post('/api/v1/auth/register')
          .send({
            email: `${name}@example.test`,
            password: 'test-password-only-123',
            displayName: name,
            ...(policyDocuments.length
              ? {
                  consents: policyDocuments.map((p) => ({
                    policyId: p.id,
                    version: p.version,
                    accepted: true,
                  })),
                }
              : {}),
          });
        if (response.status !== 201)
          throw new Error(`Registration failed ${response.status}`);
        return { ...response.body.user, token: response.body.accessToken };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
