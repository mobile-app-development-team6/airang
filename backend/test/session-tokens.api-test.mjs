import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { tokenHash } from '../dist/auth/auth.service.js';

describe('session tokens: error codes and a lost refresh response', () => {
  let ctx;
  const password = 'test-password-only-123';
  const call = (method, path, token) => {
    const pending = request(ctx.http)
      [method](`/api/v1${path}`)
      .expect((res) =>
        assertResponse(ctx.swagger, method, `/api/v1${path}`, res),
      );
    return token ? pending.set('Authorization', `Bearer ${token}`) : pending;
  };
  const me = (token) => call('get', '/users/me', token);
  const refresh = (refreshToken) =>
    call('post', '/auth/refresh').send({ refreshToken });
  const login = async (name) =>
    (
      await call('post', '/auth/login')
        .send({ email: `${name}@example.test`, password })
        .expect(200)
    ).body;
  const code = async (pending) => (await pending.expect(401)).body.code;
  const age = (token, seconds) =>
    ctx.source.query(
      `UPDATE consumed_refresh_tokens SET consumed_at=now()-interval '${seconds} seconds' WHERE token_hash=$1`,
      [tokenHash(token)],
    );
  beforeAll(async () => {
    ctx = await createApiContext('sessions');
    await ctx.user('parent');
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('answers a token that no longer works with INVALID_TOKEN, never with the wrong-password code', async () => {
    const session = await login('parent');
    expect(await code(me())).toBe('AUTH_REQUIRED');
    expect(await code(me('invalid'))).toBe('INVALID_TOKEN');
    expect(await code(me(randomBytes(32).toString('base64url')))).toBe(
      'INVALID_TOKEN',
    );
    expect(await code(me(session.refreshToken))).toBe('INVALID_TOKEN');
    expect(await code(refresh(randomBytes(32).toString('base64url')))).toBe(
      'INVALID_TOKEN',
    );

    await ctx.source.query(
      "UPDATE auth_sessions SET access_expires_at=now()-interval '1 second' WHERE access_hash=$1",
      [tokenHash(session.accessToken)],
    );
    expect(await code(me(session.accessToken))).toBe('INVALID_TOKEN');
    const renewed = (await refresh(session.refreshToken).expect(200)).body;
    expect(await code(me(session.accessToken))).toBe('INVALID_TOKEN');
    await call('post', '/auth/logout', renewed.accessToken).expect(204);
    expect(await code(me(renewed.accessToken))).toBe('INVALID_TOKEN');
    expect(await code(refresh(renewed.refreshToken))).toBe('INVALID_TOKEN');
  });

  it('keeps INVALID_CREDENTIALS for a wrong password and leaves the session signed in', async () => {
    expect(
      await code(
        call('post', '/auth/login').send({
          email: 'parent@example.test',
          password: 'wrong-password-123',
        }),
      ),
    ).toBe('INVALID_CREDENTIALS');
    const session = await login('parent');
    expect(
      await code(
        call('delete', '/users/me', session.accessToken).send({
          password: 'wrong-password-123',
          confirm: true,
        }),
      ),
    ).toBe('INVALID_CREDENTIALS');
    await me(session.accessToken).expect(200);
  });

  it('gives a client that lost the refresh response a new pair for the same token', async () => {
    const session = await login('parent');
    const lost = (await refresh(session.refreshToken).expect(200)).body;
    const retried = (await refresh(session.refreshToken).expect(200)).body;
    expect(retried.refreshToken).not.toBe(lost.refreshToken);
    expect(retried.user).toEqual(session.user);
    await me(retried.accessToken).expect(200);
    // The pair that never arrived is replaced, not left usable beside the new one.
    expect(await code(me(lost.accessToken))).toBe('INVALID_TOKEN');
    // A second lost response in a row is covered as well.
    const again = (await refresh(session.refreshToken).expect(200)).body;
    await me(again.accessToken).expect(200);
    expect(await code(me(retried.accessToken))).toBe('INVALID_TOKEN');
    // The session goes on normally from the pair that did arrive.
    const next = (await refresh(again.refreshToken).expect(200)).body;
    await me(next.accessToken).expect(200);
    expect(
      await ctx.source.query(
        'SELECT count(*)::int AS n FROM auth_sessions WHERE refresh_hash=$1 AND revoked_at IS NULL',
        [tokenHash(next.refreshToken)],
      ),
    ).toEqual([{ n: 1 }]);
  });

  it('revokes the session when a pair replaced by such a retry is presented', async () => {
    const session = await login('parent');
    const replaced = (await refresh(session.refreshToken).expect(200)).body;
    const kept = (await refresh(session.refreshToken).expect(200)).body;
    expect(await code(refresh(replaced.refreshToken))).toBe('INVALID_TOKEN');
    expect(await code(me(kept.accessToken))).toBe('INVALID_TOKEN');
    expect(await code(refresh(kept.refreshToken))).toBe('INVALID_TOKEN');
  });

  it('treats the same token as a replay once the window has passed', async () => {
    const session = await login('parent');
    const rotated = (await refresh(session.refreshToken).expect(200)).body;
    await age(session.refreshToken, 31);
    expect(await code(refresh(session.refreshToken))).toBe('INVALID_TOKEN');
    expect(await code(me(rotated.accessToken))).toBe('INVALID_TOKEN');
    expect(await code(refresh(rotated.refreshToken))).toBe('INVALID_TOKEN');
  });

  it('treats a token from before the latest rotation as a replay even inside the window', async () => {
    const session = await login('parent');
    const second = (await refresh(session.refreshToken).expect(200)).body;
    // Rotations a moment apart, as a real client makes them.
    await age(session.refreshToken, 5);
    const third = (await refresh(second.refreshToken).expect(200)).body;
    await me(third.accessToken).expect(200);
    expect(await code(refresh(session.refreshToken))).toBe('INVALID_TOKEN');
    expect(await code(me(third.accessToken))).toBe('INVALID_TOKEN');
  });
});
