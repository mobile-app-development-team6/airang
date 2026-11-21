import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';

const token = () => randomBytes(32).toString('base64url');

describe('response headers and readiness', () => {
  let ctx, user;
  beforeAll(async () => {
    ctx = await createApiContext('hardening');
    user = await ctx.user('parent');
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it.each([
    ['/api/v1/health', 200],
    ['/api/v1/auth/options', 200],
    ['/api/v1/users/me', 401],
    ['/api/v1/no-such-route', 404],
    ['/legal/privacy', 200],
    ['/api/docs-json', 200],
  ])(
    '%s forbids framing and sniffing and does not name the framework',
    async (path, status) => {
      const response = await request(ctx.http).get(path).expect(status);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['x-powered-by']).toBeUndefined();
      // Sent in production only; the test server speaks plain HTTP.
      expect(response.headers['strict-transport-security']).toBeUndefined();
    },
  );

  it('answers readiness from the database and liveness without it', async () => {
    const ready = await request(ctx.http)
      .get('/api/v1/health/ready')
      .expect(200)
      .expect((res) =>
        assertResponse(ctx.swagger, 'get', '/api/v1/health/ready', res),
      );
    expect(ready.body).toEqual({
      status: 'ok',
      service: 'airang-backend',
      database: 'ok',
    });
    expect(ready.headers['cache-control']).toBe('no-store');

    const live = ctx.app.get(DataSource);
    const original = live.query.bind(live);
    live.query = async () => {
      throw new Error('connection terminated');
    };
    try {
      const down = await request(ctx.http)
        .get('/api/v1/health/ready')
        .expect(503)
        .expect((res) =>
          assertResponse(ctx.swagger, 'get', '/api/v1/health/ready', res),
        );
      expect(down.body.code).toBe('DATABASE_UNAVAILABLE');
      await request(ctx.http)
        .get('/api/v1/health')
        .expect(200, { status: 'ok', service: 'airang-backend' });
    } finally {
      live.query = original;
    }
    await request(ctx.http).get('/api/v1/health/ready').expect(200);
  });

  it('counts requests by the connection, ignoring X-Forwarded-For, unless a proxy is trusted', async () => {
    const preview = (address) =>
      request(ctx.http)
        .post('/api/v1/invites/preview')
        .set('Authorization', `Bearer ${user.token}`)
        .set('X-Forwarded-For', address)
        .send({ token: token() });
    for (let n = 0; n < 10; n++) await preview('203.0.113.1').expect(404);
    await preview('203.0.113.1').expect(429);
    // A different claimed address does not get a fresh allowance.
    await preview('198.51.100.7').expect(429);
  });
});

describe('rate limits behind one trusted proxy', () => {
  let ctx, user;
  beforeAll(async () => {
    ctx = await createApiContext('trustproxy', {
      config: { TRUST_PROXY: '1' },
    });
    user = await ctx.user('parent');
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('counts each forwarded client on its own', async () => {
    const preview = (address) =>
      request(ctx.http)
        .post('/api/v1/invites/preview')
        .set('Authorization', `Bearer ${user.token}`)
        .set('X-Forwarded-For', address)
        .send({ token: token() });
    for (let n = 0; n < 10; n++) await preview('203.0.113.1').expect(404);
    await preview('203.0.113.1').expect(429);
    await preview('198.51.100.7').expect(404);
    // Only the hop added by the trusted proxy counts; a client cannot pick its own bucket.
    await preview('192.0.2.99, 203.0.113.1').expect(429);
  });
});
