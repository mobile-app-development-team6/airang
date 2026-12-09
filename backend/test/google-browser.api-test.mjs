import { it, expect, jest } from '@jest/globals';
import request from 'supertest';
import { randomBytes, createHash } from 'node:crypto';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { GoogleBrowserService } from '../dist/auth/google-browser.service.js';
const opaque = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const audience = '123-browser-test.apps.googleusercontent.com';
const fingerprint = Array(32).fill('AB').join(':');
const settings = {
  GOOGLE_CLIENT_IDS: audience,
  GOOGLE_BROWSER_CLIENT_ID: audience,
  GOOGLE_BROWSER_CLIENT_SECRET: 'synthetic-test-secret',
  GOOGLE_BROWSER_CALLBACK_URL:
    'https://example.test/api/v1/auth/google/browser/callback',
  GOOGLE_BROWSER_RETURN_URL: 'https://example.test/auth/google/return',
  GOOGLE_BROWSER_ANDROID_SHA256: fingerprint,
};
async function context(config = {}) {
  const tokens = new Map(),
    codes = new Map(),
    exchanges = [];
  const ctx = await createApiContext('googlebrowser', {
    config: { ...settings, ...config },
    googleBrowserOAuth: {
      async exchange(code) {
        exchanges.push(code);
        if (!codes.has(code)) throw new Error('provider secret must not leak');
        return codes.get(code);
      },
    },
    googleIdentity: {
      async verify(token, expectedAudience) {
        if (expectedAudience !== audience || !tokens.has(token))
          throw new UnauthorizedException({
            code: 'GOOGLE_TOKEN_INVALID',
            message: 'Invalid token',
          });
        return tokens.get(token);
      },
    },
  });
  const api = (method, path, user) => {
    const r = request(ctx.http)[method]('/api/v1' + path);
    return user
      ? r.set('Authorization', 'Bearer ' + (user.token ?? user.accessToken))
      : r;
  };
  const start = async (purpose = 'login', user, extra = {}) => {
    const verifier = opaque(),
      appState = opaque();
    const input = {
      purpose,
      appState,
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      codeChallengeMethod: 'S256',
      ...extra,
    };
    const response = await api('post', '/auth/google/browser/start', user)
      .send(input)
      .expect(200);
    assertResponse(
      ctx.swagger,
      'post',
      '/api/v1/auth/google/browser/start',
      response,
    );
    const url = new URL(response.body.authorizationUrl);
    return {
      verifier,
      appState,
      url,
      state: url.searchParams.get('state'),
      nonce: url.searchParams.get('nonce'),
    };
  };
  const callback = async (attempt, claims = {}) => {
    const code = opaque(),
      token = opaque();
    tokens.set(token, {
      subject: 'subject-' + attempt.state,
      email: ('google-' + attempt.state + '@example.test').toLowerCase(),
      name: 'Synthetic Google User',
      nonce: attempt.nonce,
      ...claims,
    });
    codes.set(code, token);
    const response = await api('get', '/auth/google/browser/callback')
      .query({
        state: attempt.state,
        code,
        scope: 'openid email profile',
        authuser: '0',
        prompt: 'select_account',
      })
      .expect(302);
    assertResponse(
      ctx.swagger,
      'get',
      '/api/v1/auth/google/browser/callback',
      response,
    );
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    const url = new URL(response.headers.location);
    expect(url.origin + url.pathname).toBe(settings.GOOGLE_BROWSER_RETURN_URL);
    expect(url.searchParams.get('state')).toBe(attempt.appState);
    expect([...url.searchParams.keys()].sort()).toEqual(
      url.searchParams.has('code') ? ['code', 'state'] : ['error', 'state'],
    );
    expect(url.href).not.toContain(code);
    expect(url.href).not.toContain(token);
    return {
      code: url.searchParams.get('code'),
      error: url.searchParams.get('error'),
      verifier: attempt.verifier,
    };
  };
  const exchange = (proof, user, extra = {}) =>
    api('post', '/auth/google/browser/exchange', user).send({
      code: proof.code,
      codeVerifier: proof.verifier,
      ...extra,
    });
  return { ...ctx, api, start, callback, exchange, tokens, codes, exchanges };
}

it('uses the shared account/session path for new and returning Google users and never stores raw handoff credentials', async () => {
  const c = await context();
  try {
    expect((await c.api('get', '/auth/options')).body).toMatchObject({
      googleEnabled: true,
      googleBrowserEnabled: true,
    });
    const attempt = await c.start();
    expect(attempt.state).not.toBe(attempt.appState);
    expect(attempt.url.origin + attempt.url.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    expect(attempt.url.searchParams.get('scope')).toBe('openid email profile');
    expect(attempt.url.searchParams.has('client_secret')).toBe(false);
    const identity = {
      subject: 'returning-subject',
      email: 'browser-new@example.test',
    };
    const proof = await c.callback(attempt, identity);
    const response = await c.exchange(proof).expect(200);
    assertResponse(
      c.swagger,
      'post',
      '/api/v1/auth/google/browser/exchange',
      response,
    );
    const first = response.body;
    expect(first.expiresIn).toBe(900);
    await c.api('get', '/users/me', first).expect(200);
    const again = await c
      .exchange(await c.callback(await c.start(), identity))
      .expect(200);
    expect(again.body.user.id).toBe(first.user.id);
    const [row] = await c.source.query(
      'SELECT * FROM google_browser_attempts WHERE state_hash=$1',
      [hash(attempt.state)],
    );
    expect(row.google_email).toBeNull();
    expect(row.google_subject).toBeNull();
    expect(JSON.stringify(row)).not.toContain(attempt.state);
    expect(JSON.stringify(row)).not.toContain(attempt.nonce);
    expect(JSON.stringify(row)).not.toContain(proof.code);
    expect(
      (
        await c.source.query('SELECT password_enabled FROM users WHERE id=$1', [
          first.user.id,
        ])
      )[0].password_enabled,
    ).toBe(false);
  } finally {
    await c.close();
  }
});

it('binds the handoff to PKCE and atomically allows only one competing exchange to create a session', async () => {
  const c = await context();
  try {
    const proof = await c.callback(await c.start());
    expect(
      (await c.exchange({ ...proof, verifier: opaque() }).expect(401)).body
        .code,
    ).toBe('GOOGLE_PKCE_INVALID');
    const results = await Promise.all([c.exchange(proof), c.exchange(proof)]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 401,
    ]);
    expect(results.find((r) => r.status === 401).body.code).toBe(
      'GOOGLE_BROWSER_CODE_USED',
    );
    expect(
      Number(
        (await c.source.query('SELECT count(*) n FROM auth_sessions'))[0].n,
      ),
    ).toBe(1);
  } finally {
    await c.close();
  }
});

it('rejects forged, expired, replayed and malformed state; cancellation does not contact Google', async () => {
  const c = await context();
  const warned = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => {});
  // A refused state is read by a person in a browser: a page with fixed
  // text and a way back to the app, never JSON and never a request value.
  const refused = async (query) => {
    const page = await c
      .api('get', '/auth/google/browser/callback')
      .query(query)
      .expect(401)
      .expect('Content-Type', /^text\/html/)
      .expect('Cache-Control', 'no-store');
    expect(page.headers['content-security-policy']).toContain(
      "default-src 'none'",
    );
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    expect(page.headers.location).toBeUndefined();
    expect(page.text).toContain('로그인을 완료하지 못했어요');
    expect(page.text).toContain(
      `<a href="${settings.GOOGLE_BROWSER_RETURN_URL}">`,
    );
    expect(page.text).not.toMatch(/<script|<form|statusCode/);
    for (const value of Object.values(query).flat())
      expect(page.text).not.toContain(value);
    return page;
  };
  try {
    expect(
      c.swagger.paths['/api/v1/auth/google/browser/callback'].get.responses[401]
        .content,
    ).toHaveProperty(['text/html']);
    await refused({ state: opaque(), code: 'untrusted-code' });
    await refused({ state: ['x-forged', 'y-forged'], code: 'untrusted-code' });
    await refused({ code: 'untrusted-code' });
    const expired = await c.start();
    await c.source.query(
      "UPDATE google_browser_attempts SET expires_at=now()-interval '1 second' WHERE state_hash=$1",
      [hash(expired.state)],
    );
    // Expiry never sends anything to the app, even while the attempt is
    // still on record: the same page, and nothing about the attempt in it.
    for (let i = 0; i < 2; i++) {
      const late = await refused({ state: expired.state, code: 'unused-code' });
      expect(late.text).not.toContain(expired.appState);
    }
    const cancelled = await c.start();
    const result = await c
      .api('get', '/auth/google/browser/callback')
      .query({
        state: cancelled.state,
        error: 'access_denied',
        error_description: 'untrusted message',
      })
      .expect(302);
    expect(new URL(result.headers.location).searchParams.get('error')).toBe(
      'access_denied',
    );
    expect(result.headers.location).not.toContain('untrusted');
    await refused({ state: cancelled.state, error: 'access_denied' });
    expect(c.exchanges).toHaveLength(0);
    const used = await c.start();
    const proof = await c.callback(used);
    await refused({ state: used.state, code: 'replay-code' });
    expect(c.exchanges).toHaveLength(1);
    // The replay did not disturb the sign-in that is under way.
    await c.exchange(proof).expect(200);
    expect(
      Number(
        (
          await c.source.query(
            'SELECT count(*) n FROM google_browser_attempts WHERE handoff_hash IS NOT NULL',
          )
        )[0].n,
      ),
    ).toBe(1);
    const lines = warned.mock.calls.map(([line]) => String(line));
    expect(lines.filter((line) => line.startsWith('Google callback'))).toEqual([
      'Google callback refused | reason=state-unknown-expired-or-used',
      'Google callback refused | reason=state-missing-or-malformed',
      'Google callback refused | reason=state-missing-or-malformed',
      'Google callback refused | reason=state-unknown-expired-or-used',
      'Google callback refused | reason=state-unknown-expired-or-used',
      'Google callback refused | reason=state-unknown-expired-or-used',
      'Google callback refused | reason=state-unknown-expired-or-used',
    ]);
  } finally {
    warned.mockRestore();
    await c.close();
  }
});

it('checks nonce and verification failures and never reflects Google secrets or issues a handoff on failure', async () => {
  const c = await context();
  const warned = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => {});
  try {
    const first = await c.start();
    const mismatched = await c.callback(first, {
      nonce: 'wrong-nonce',
    });
    expect(mismatched.code).toBeNull();
    expect(mismatched.error).toBe('GOOGLE_TOKEN_INVALID');
    const attempt = await c.start();
    const response = await c
      .api('get', '/auth/google/browser/callback')
      .query({ state: attempt.state, code: 'unknown-provider-code' })
      .expect(302);
    expect(new URL(response.headers.location).searchParams.get('error')).toBe(
      'GOOGLE_OAUTH_CONFIGURATION',
    );
    expect(response.headers.location).not.toContain('secret');
    expect(
      Number((await c.source.query('SELECT count(*) n FROM users'))[0].n),
    ).toBe(0);
    const denied = await c.start('link', await c.user('trace-owner'));
    await c
      .api('get', '/auth/google/browser/callback')
      .query({ state: denied.state, error: 'interaction_required' })
      .expect(302);
    // Each failure leaves its purpose, step and an identifier of the cause,
    // and nothing a sign-in could be replayed or a person identified with.
    const lines = warned.mock.calls.map(([line]) => String(line));
    expect(lines.filter((line) => line.startsWith('Google callback'))).toEqual([
      'Google callback failed | purpose=login step=nonce reason=GOOGLE_TOKEN_INVALID error=none http=none type=UnauthorizedException code=none',
      'Google callback failed | purpose=login step=exchange reason=none error=none http=none type=Error code=none',
      'Google callback failed | purpose=link step=google error=interaction_required',
    ]);
    for (const secret of [
      first.state,
      first.nonce,
      first.appState,
      attempt.state,
      denied.state,
      'unknown-provider-code',
      'wrong-nonce',
      'provider secret',
      '@example.test',
    ])
      expect(lines.join('\n')).not.toContain(secret);
  } finally {
    warned.mockRestore();
    await c.close();
  }
});

it('distinguishes expired and unknown handoff codes and retains a code for current-policy consent completion only', async () => {
  const docs = [
    {
      id: 'terms',
      title: 'Terms',
      version: 'test-1',
      url: 'https://example.test/terms',
      required: true,
    },
    {
      id: 'privacy',
      title: 'Privacy',
      version: 'test-1',
      url: 'https://example.test/privacy',
      required: true,
    },
  ];
  const c = await context({ AUTH_POLICY_DOCUMENTS: JSON.stringify(docs) });
  try {
    const proof = await c.callback(await c.start());
    expect((await c.exchange(proof).expect(400)).body.code).toBe(
      'POLICY_CONSENT_REQUIRED',
    );
    expect(
      Number((await c.source.query('SELECT count(*) n FROM users'))[0].n),
    ).toBe(0);
    const response = await c
      .exchange(proof, undefined, {
        consents: docs.map((d) => ({
          policyId: d.id,
          version: d.version,
          accepted: true,
        })),
      })
      .expect(200);
    expect(
      await c.source.query(
        'SELECT * FROM user_policy_consents WHERE user_id=$1',
        [response.body.user.id],
      ),
    ).toHaveLength(2);
    const expired = await c.callback(await c.start());
    await c.source.query(
      "UPDATE google_browser_attempts SET handoff_expires_at=now()-interval '1 second' WHERE handoff_hash=$1",
      [hash(expired.code)],
    );
    expect((await c.exchange(expired).expect(401)).body.code).toBe(
      'GOOGLE_BROWSER_CODE_EXPIRED',
    );
    expect(
      (await c.exchange({ code: opaque(), verifier: opaque() }).expect(401))
        .body.code,
    ).toBe('GOOGLE_CHALLENGE_INVALID');
    await c.app.get(GoogleBrowserService).purge();
    const [row] = await c.source.query(
      'SELECT google_email FROM google_browser_attempts WHERE handoff_hash=$1',
      [hash(expired.code)],
    );
    expect(row.google_email).toBeNull();
  } finally {
    await c.close();
  }
});

it('preserves existing-email link-required handling and blocks only new Google registrations when policies are unavailable', async () => {
  const c = await context();
  try {
    await c.user('same');
    const proof = await c.callback(await c.start(), {
      email: 'same@example.test',
    });
    expect((await c.exchange(proof).expect(409)).body.code).toBe(
      'GOOGLE_LINK_REQUIRED',
    );
  } finally {
    await c.close();
  }
  const disabled = await context({ AUTH_REQUIRE_POLICY_DOCUMENTS: 'true' });
  try {
    const old = await disabled.source.query(
      "INSERT INTO users(email,display_name,password_hash,password_enabled) VALUES('old@example.test','Old','unused',false) RETURNING id",
    );
    await disabled.source.query(
      'INSERT INTO google_identities(user_id,subject) VALUES($1,$2)',
      [old[0].id, 'known-subject'],
    );
    const returning = await disabled.callback(await disabled.start(), {
      subject: 'known-subject',
      email: 'old@example.test',
    });
    expect((await disabled.exchange(returning).expect(200)).body.user.id).toBe(
      old[0].id,
    );
    const fresh = await disabled.callback(await disabled.start());
    expect((await disabled.exchange(fresh).expect(503)).body.code).toBe(
      'POLICY_NOT_CONFIGURED',
    );
  } finally {
    await disabled.close();
  }
});

it('binds link/delete proofs to purpose, account and original session, preserving password checks and one-time use', async () => {
  const c = await context();
  try {
    const owner = await c.user('owner'),
      outsider = await c.user('outsider');
    const second = (
      await c
        .api('post', '/auth/login')
        .send({
          email: 'owner@example.test',
          password: 'test-password-only-123',
        })
        .expect(200)
    ).body;
    const make = async (purpose, subject = 'owner-subject') =>
      c.callback(await c.start(purpose, owner), {
        subject,
        email: 'owner@example.test',
      });
    const proof = await make('link');
    await c.exchange(proof, outsider).expect(401);
    await c.exchange(proof, second).expect(401);
    await c.exchange(proof).expect(401);
    const result = await c.exchange(proof, owner).expect(200);
    expect(result.body.purpose).toBe('link');
    expect(result.body.accessToken).toBeUndefined();
    const googleReauthToken = result.body.reauthToken;
    await c
      .api('delete', '/users/me', owner)
      .send({ confirm: true, googleReauthToken })
      .expect(401);
    await c
      .api('post', '/users/me/google', owner)
      .send({ password: 'wrong-password', googleReauthToken })
      .expect(401);
    await c
      .api('post', '/users/me/google', second)
      .send({ password: 'test-password-only-123', googleReauthToken })
      .expect(401);
    await c
      .api('post', '/users/me/google', owner)
      .send({ password: 'test-password-only-123', googleReauthToken })
      .expect(200);
    await c
      .api('post', '/users/me/google', owner)
      .send({ password: 'test-password-only-123', googleReauthToken })
      .expect(401);
    const deletion = (await c.exchange(await make('delete'), owner).expect(200))
      .body;
    await c
      .api('delete', '/users/me', owner)
      .send({
        confirm: true,
        password: 'test-password-only-123',
        googleReauthToken: deletion.reauthToken,
      })
      .expect(400);
    const removed = await c
      .api('delete', '/users/me', owner)
      .send({ confirm: true, googleReauthToken: deletion.reauthToken })
      .expect(202);
    expect(removed.body.state).toBe('completed');
    await c.api('get', '/users/me', owner).expect(401);
    await c.api('get', '/users/me', outsider).expect(200);
  } finally {
    await c.close();
  }
});

it('requires authentication for sensitive purposes and refuses arbitrary redirect/PKCE parameters; static return pages reveal no codes', async () => {
  const c = await context();
  try {
    for (const extra of [{ purpose: 'link' }, { purpose: 'delete' }]) {
      await c
        .api('post', '/auth/google/browser/start')
        .send({ appState: opaque(), codeChallenge: opaque(), ...extra })
        .expect(401);
    }
    for (const extra of [
      { redirectUri: 'https://evil.test' },
      { codeChallengeMethod: 'plain' },
      { purpose: 'unknown' },
      { appState: 'too-short' },
      { appState: opaque() + '\n' },
      { codeChallenge: opaque() + '\n' },
    ]) {
      await c
        .api('post', '/auth/google/browser/start')
        .send({ appState: opaque(), codeChallenge: opaque(), ...extra })
        .expect(400);
    }
    const links = await request(c.http)
      .get('/.well-known/assetlinks.json')
      .expect(200);
    expect(links.body[0].target).toEqual({
      namespace: 'android_app',
      package_name: 'com.airang.app',
      sha256_cert_fingerprints: [fingerprint],
    });
    const secret = opaque();
    const page = await request(c.http)
      .get('/auth/google/return?code=' + secret + '&state=' + opaque())
      .expect(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['content-security-policy']).toContain(
      "default-src 'none'",
    );
    expect(page.text).not.toContain(secret);
  } finally {
    await c.close();
  }
  const off = await context({ GOOGLE_BROWSER_ANDROID_SHA256: '' });
  try {
    expect((await off.api('get', '/auth/options')).body).toMatchObject({
      googleEnabled: true,
      googleBrowserEnabled: false,
    });
    expect(
      (
        await off
          .api('post', '/auth/google/browser/start')
          .send({ appState: opaque(), codeChallenge: opaque() })
          .expect(503)
      ).body.code,
    ).toBe('GOOGLE_NOT_CONFIGURED');
    expect(
      (await request(off.http).get('/.well-known/assetlinks.json')).body,
    ).toEqual([]);
  } finally {
    await off.close();
  }
});

it('refuses expired reauthentication, different Google accounts and proofs from a logged-out session', async () => {
  const c = await context();
  try {
    const owner = await c.user('expiry-owner');
    const wrong = await c.callback(await c.start('link', owner), {
      email: 'different@example.test',
    });
    expect((await c.exchange(wrong, owner).expect(400)).body.code).toBe(
      'GOOGLE_EMAIL_MISMATCH',
    );
    const unlinkedDelete = await c.callback(await c.start('delete', owner), {
      email: 'expiry-owner@example.test',
    });
    await c.exchange(unlinkedDelete, owner).expect(401);
    const handoff = await c.callback(await c.start('link', owner), {
      subject: 'expiry-owner-google',
      email: 'expiry-owner@example.test',
    });
    const proof = (await c.exchange(handoff, owner).expect(200)).body
      .reauthToken;
    await c.source.query(
      "UPDATE google_browser_reauth SET expires_at=now()-interval '1 second' WHERE token_hash=$1",
      [hash(proof)],
    );
    await c
      .api('post', '/users/me/google', owner)
      .send({ password: 'test-password-only-123', googleReauthToken: proof })
      .expect(401);
    const active = (
      await c
        .exchange(
          await c.callback(await c.start('link', owner), {
            email: 'expiry-owner@example.test',
          }),
          owner,
        )
        .expect(200)
    ).body.reauthToken;
    await c.api('post', '/auth/logout', owner).expect(204);
    await c
      .api('post', '/users/me/google', owner)
      .send({ password: 'test-password-only-123', googleReauthToken: active })
      .expect(401);
    const next = (
      await c
        .api('post', '/auth/login')
        .send({
          email: 'expiry-owner@example.test',
          password: 'test-password-only-123',
        })
        .expect(200)
    ).body;
    await c
      .api('post', '/users/me/google', next)
      .send({ password: 'test-password-only-123', googleReauthToken: active })
      .expect(401);
    expect(
      await c.source.query('SELECT * FROM google_identities'),
    ).toHaveLength(0);
  } finally {
    await c.close();
  }
});
