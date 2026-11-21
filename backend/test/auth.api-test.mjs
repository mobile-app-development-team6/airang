import 'reflect-metadata';
import { beforeAll, afterAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { databaseOptions } from '../dist/database/database.options.js';
import { tokenHash } from '../dist/auth/auth.service.js';

describe('auth over HTTP with isolated PostgreSQL', () => {
  const schema = `auth_${randomUUID().replaceAll('-', '')}`;
  let admin, source, app, http, initial;
  const password = 'test-password-only-123';
  beforeAll(async () => {
    const value = process.env.TEST_DATABASE_URL;
    if (!value) throw new Error('TEST_DATABASE_URL is required');
    const url = new URL(value);
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      !url.pathname.endsWith('_test')
    )
      throw new Error('Only local _test databases are allowed');
    admin = new Client({ connectionString: value });
    await admin.connect();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.toString();
    process.env.NODE_ENV = 'test';
    source = new DataSource({ ...databaseOptions(process.env), schema });
    await source.initialize();
    await source.runMigrations();
    const { AppModule } = await import('../dist/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    http = app.getHttpServer();
  });
  afterAll(async () => {
    await app?.close();
    if (source?.isInitialized) await source.destroy();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });
  it('registers atomically, normalizes email and never returns or stores cleartext secrets', async () => {
    const response = await request(http)
      .post('/api/v1/auth/register')
      .send({
        email: ' Parent@Example.Test ',
        password,
        displayName: ' Parent ',
      })
      .expect(201);
    initial = response.body;
    expect(initial.user).toEqual({
      id: expect.any(String),
      email: 'parent@example.test',
      displayName: 'Parent',
    });
    expect(initial.accessToken).toMatch(/^[\w-]{43}$/);
    const [row] = await source.query(
      'SELECT password_hash FROM users WHERE id=$1',
      [initial.user.id],
    );
    expect(row.password_hash).toMatch(/^scrypt-v1\$/);
    expect(row.password_hash).not.toContain(password);
    const [session] = await source.query(
      'SELECT access_hash,refresh_hash FROM auth_sessions WHERE user_id=$1',
      [initial.user.id],
    );
    expect(session.access_hash).toBe(tokenHash(initial.accessToken));
    expect(session.refresh_hash).toBe(tokenHash(initial.refreshToken));
    expect(JSON.stringify(initial)).not.toContain('password');
  });
  it('rejects mass assignment, invalid inputs and duplicate accounts', async () => {
    await request(http)
      .post('/api/v1/auth/register')
      .send({
        email: 'other@example.test',
        password,
        displayName: 'Other',
        role: 'admin',
      })
      .expect(400);
    await request(http)
      .post('/api/v1/auth/register')
      .send({ email: 'bad', password: 'short', displayName: '' })
      .expect(400);
    await request(http)
      .post('/api/v1/auth/register')
      .send({
        email: 'PARENT@example.test',
        password,
        displayName: 'Duplicate',
      })
      .expect(409);
    expect(
      (await source.query('SELECT count(*)::int AS count FROM users'))[0].count,
    ).toBe(1);
  });
  it('makes concurrent duplicate registration atomic without orphan sessions', async () => {
    const account = {
      email: 'concurrent@example.test',
      password,
      displayName: 'Concurrent',
    };
    const results = await Promise.all([
      request(http).post('/api/v1/auth/register').send(account),
      request(http).post('/api/v1/auth/register').send(account),
    ]);
    expect(
      results.map((response) => response.status).sort((a, b) => a - b),
    ).toEqual([201, 409]);
    const rows = await source.query(
      'SELECT s.id FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE u.email=$1',
      [account.email],
    );
    expect(rows).toHaveLength(1);
  });
  it('authenticates against persistent sessions and rejects missing, forged and refresh-as-access tokens', async () => {
    await request(http).get('/api/v1/users/me').expect(401);
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer invalid')
      .expect(401);
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${initial.refreshToken}`)
      .expect(401);
    const me = await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${initial.accessToken}`)
      .expect(200);
    expect(me.body).toEqual(initial.user);
  });
  it('uses the same public error for unknown accounts and wrong passwords', async () => {
    const wrong = await request(http)
      .post('/api/v1/auth/login')
      .send({ email: 'parent@example.test', password: 'wrong-password-123' })
      .expect(401);
    const missing = await request(http)
      .post('/api/v1/auth/login')
      .send({ email: 'missing@example.test', password })
      .expect(401);
    expect(wrong.body).toEqual(missing.body);
    await request(http)
      .post('/api/v1/auth/login')
      .send({ email: 'parent@example.test', password })
      .expect(200);
  });
  it('rotates tokens, rejects previous access and commits revocation on refresh replay', async () => {
    const rotated = await request(http)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: initial.refreshToken })
      .expect(200);
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${initial.accessToken}`)
      .expect(401);
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${rotated.body.accessToken}`)
      .expect(200);
    // A repeat right after the rotation is a lost response (see
    // session-tokens.api-test.mjs); past that window it is a replay.
    await source.query(
      "UPDATE consumed_refresh_tokens SET consumed_at=now()-interval '31 seconds' WHERE token_hash=$1",
      [tokenHash(initial.refreshToken)],
    );
    await request(http)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: initial.refreshToken })
      .expect(401);
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${rotated.body.accessToken}`)
      .expect(401);
    await request(http)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rotated.body.refreshToken })
      .expect(401);
  });
  it('serializes concurrent refresh of one token and keeps only the later pair valid', async () => {
    const login = (
      await request(http)
        .post('/api/v1/auth/login')
        .send({ email: 'parent@example.test', password })
        .expect(200)
    ).body;
    const results = await Promise.all([
      request(http)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: login.refreshToken }),
      request(http)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: login.refreshToken }),
    ]);
    // The second request finds the token just consumed by the first and is
    // answered like a retry after a lost response: it replaces the first pair.
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const access = [];
    for (const result of results)
      access.push(
        (
          await request(http)
            .get('/api/v1/users/me')
            .set('Authorization', `Bearer ${result.body.accessToken}`)
        ).status,
      );
    expect([...access].sort((a, b) => a - b)).toEqual([200, 401]);
    const replaced = results[access.indexOf(401)].body;
    const kept = results[access.indexOf(200)].body;
    // A client that kept the replaced pair replays it later: the session ends.
    await request(http)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: replaced.refreshToken })
      .expect(401);
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${kept.accessToken}`)
      .expect(401);
  });
  it('enforces expiry and makes logout invalidate both tokens', async () => {
    const login = (
      await request(http)
        .post('/api/v1/auth/login')
        .send({ email: 'parent@example.test', password })
        .expect(200)
    ).body;
    await source.query(
      "UPDATE auth_sessions SET access_expires_at=now()-interval '1 second' WHERE access_hash=$1",
      [tokenHash(login.accessToken)],
    );
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${login.accessToken}`)
      .expect(401);
    const refreshed = (
      await request(http)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: login.refreshToken })
        .expect(200)
    ).body;
    await request(http)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${refreshed.accessToken}`)
      .expect(204);
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${refreshed.accessToken}`)
      .expect(401);
    await request(http)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshed.refreshToken })
      .expect(401);
  });
  it('rejects expired refresh sessions even when an access expiry is still in the future', async () => {
    const login = (
      await request(http)
        .post('/api/v1/auth/login')
        .send({ email: 'parent@example.test', password })
        .expect(200)
    ).body;
    await source.query(
      "UPDATE auth_sessions SET refresh_expires_at=now()-interval '1 second' WHERE refresh_hash=$1",
      [tokenHash(login.refreshToken)],
    );
    await request(http)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${login.accessToken}`)
      .expect(401);
    await request(http)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.refreshToken })
      .expect(401);
  });
  it('publishes matching Swagger routes and write-only password schema', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().addBearerAuth().build(),
    );
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/auth/register',
        '/api/v1/auth/login',
        '/api/v1/auth/refresh',
        '/api/v1/auth/logout',
        '/api/v1/users/me',
      ]),
    );
    expect(
      document.components.schemas.RegisterDto.properties.password.writeOnly,
    ).toBe(true);
    expect(document.paths['/api/v1/users/me'].get.security).toEqual([
      { bearer: [] },
    ]);
  });
  it('rate limits repeated malformed registration requests before password hashing', async () => {
    let limited = false;
    for (let attempt = 0; attempt < 21; attempt++) {
      const response = await request(http)
        .post('/api/v1/auth/register')
        .send({});
      expect([400, 429]).toContain(response.status);
      if (response.status === 429) {
        expect(response.body.code).toBe('RATE_LIMITED');
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });
});
