import { beforeAll, afterAll, it, expect } from '@jest/globals';
import { UnauthorizedException } from '@nestjs/common';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { RecoveryService } from '../dist/auth/recovery.service.js';
import { tokenHash } from '../dist/auth/auth.service.js';
import { assertResponse } from './support/openapi-contract.mjs';
let c,
  user,
  claims = new Map(),
  sent = [],
  failMail = false;
const audience = '123-test.apps.googleusercontent.com';
const docs = [
  {
    id: 'terms',
    title: '이용약관',
    version: 'test-1',
    url: 'https://example.test/terms',
    required: true,
  },
  {
    id: 'privacy',
    title: '개인정보 안내',
    version: 'test-1',
    url: 'https://example.test/privacy',
    required: true,
  },
  {
    id: 'marketing',
    title: '선택 안내',
    version: 'test-1',
    url: 'https://example.test/marketing',
    required: false,
  },
];
const consents = docs.map((d) => ({
  policyId: d.id,
  version: d.version,
  accepted: d.required,
}));
const call = (m, p, u) => {
  const r = request(c.http)
    [m]('/api/v1' + p)
    .expect((res) => assertResponse(c.swagger, m, '/api/v1' + p, res));
  return u ? r.set('Authorization', 'Bearer ' + u.token) : r;
};
async function googleBody(subject, email, extra = {}) {
  const ch = (await call('post', '/auth/google/challenges').expect(201)).body;
  const idToken = 'test-' + ch.id;
  claims.set(idToken, {
    subject,
    email,
    name: 'Google 보호자',
    nonce: ch.nonce,
  });
  return { idToken, challengeId: ch.id, ...extra };
}
const flush = () => c.app.get(RecoveryService).onModuleDestroy();
const reset = async (email) => {
  await call('post', '/auth/password-reset/requests')
    .send({ email })
    .expect(202);
  await flush();
  return new URL(sent.at(-1).link).hash.slice(7);
};
beforeAll(async () => {
  c = await createApiContext('identity', {
    config: {
      GOOGLE_CLIENT_IDS: audience,
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'test-only-mail-key',
      MAIL_FROM: 'AIRANG <test@example.test>',
      PASSWORD_RESET_URL: 'https://example.test/reset-password',
      AUTH_POLICY_DOCUMENTS: JSON.stringify(docs),
    },
    googleIdentity: {
      async verify(token) {
        if (!claims.has(token))
          throw new UnauthorizedException({
            code: 'GOOGLE_TOKEN_INVALID',
            message: 'Invalid token',
          });
        return claims.get(token);
      },
    },
    resetMailer: {
      async send(to, link, key) {
        if (failMail) throw new Error('provider unavailable');
        sent.push({ to, link, key });
      },
    },
  });
  user = await c.user('owner');
});
afterAll(async () => {
  await c?.close();
});
it('records exact policy versions and false optional consent; rejects spoofed, missing and duplicate required documents', async () => {
  const options = (await call('get', '/auth/options').expect(200)).body;
  expect(options).toMatchObject({
    googleEnabled: true,
    passwordResetEnabled: true,
    registrationEnabled: true,
  });
  const base = {
    email: 'new@example.test',
    password: 'test-password-only-123',
    displayName: '보호자',
  };
  await call('post', '/auth/register').send(base).expect(400);
  await call('post', '/auth/register')
    .send({ ...base, consents: [null] })
    .expect(400);
  await call('post', '/auth/register')
    .send({
      ...base,
      consents: [{ ...consents[0], version: 'old' }, ...consents.slice(1)],
    })
    .expect(400);
  await call('post', '/auth/register')
    .send({ ...base, consents: [...consents, consents[0]] })
    .expect(400);
  const r = (
    await call('post', '/auth/register')
      .send({ ...base, consents })
      .expect(201)
  ).body;
  const saved = (
    await call('get', '/users/me/consents', { token: r.accessToken }).expect(
      200,
    )
  ).body.items;
  expect(saved).toHaveLength(3);
  expect(saved.find((p) => p.policyId === 'marketing').accepted).toBe(false);
  expect(saved.every((p) => p.version === 'test-1' && p.recordedAt)).toBe(true);
  const own = (await call('get', '/users/me/consents', user)).body.items;
  expect(own.every((p) => p.accepted)).toBe(true);
});
it('creates and logs in a Google-only account with a one-use challenge, rejecting wrong nonce and email collision', async () => {
  const body = await googleBody('new-sub', 'google@example.test', { consents });
  const result = (await call('post', '/auth/google').send(body).expect(200))
    .body;
  const google = { token: result.accessToken, id: result.user.id };
  expect((await call('get', '/users/me/auth-methods', google)).body).toEqual({
    passwordEnabled: false,
    googleLinked: true,
  });
  await call('post', '/auth/google').send(body).expect(401);
  const wrong = await googleBody('new-sub', 'google@example.test');
  claims.get(wrong.idToken).nonce = 'wrong';
  await call('post', '/auth/google').send(wrong).expect(401);
  await call('post', '/auth/google')
    .send(await googleBody('other-sub', user.email, { consents }))
    .expect(409);
  const expired = await googleBody('new-sub', 'google@example.test');
  await c.source.query(
    "UPDATE google_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",
    [expired.challengeId],
  );
  await call('post', '/auth/google').send(expired).expect(401);
  const renewed = (
    await call('post', '/auth/google')
      .send(await googleBody('new-sub', 'google@example.test'))
      .expect(200)
  ).body;
  expect(renewed.user.id).toBe(google.id);
  const deletion = await call('delete', '/users/me', {
    token: renewed.accessToken,
  })
    .send({
      ...(await googleBody('new-sub', 'google@example.test')),
      confirm: true,
    })
    .expect(202);
  expect(deletion.body.state).toBe('completed');
});
it('links only the authenticated same-email account after password reauthentication', async () => {
  const body = await googleBody('owner-sub', user.email);
  await call('post', '/users/me/google', user)
    .send({ ...body, password: 'wrong-password-123' })
    .expect(401);
  await call('post', '/users/me/google', user)
    .send({ ...body, password: 'test-password-only-123' })
    .expect(200);
  expect(
    (await call('get', '/users/me/auth-methods', user)).body.googleLinked,
  ).toBe(true);
  const signed = (
    await call('post', '/auth/google')
      .send(await googleBody('owner-sub', user.email))
      .expect(200)
  ).body;
  expect(signed.user.id).toBe(user.id);
});
it('does not enumerate accounts, expose reset secrets or send duplicate mail during cooldown', async () => {
  const known = (
    await call('post', '/auth/password-reset/requests')
      .send({ email: user.email })
      .expect(202)
  ).body;
  const unknown = (
    await call('post', '/auth/password-reset/requests')
      .send({ email: 'unknown@example.test' })
      .expect(202)
  ).body;
  expect(known).toEqual(unknown);
  await flush();
  expect(sent).toHaveLength(1);
  await call('post', '/auth/password-reset/requests')
    .send({ email: user.email })
    .expect(202);
  await flush();
  expect(sent).toHaveLength(1);
  const token = new URL(sent[0].link).hash.slice(7);
  expect(token).toHaveLength(43);
  expect(new URL(sent[0].link).search).toBe('');
  const rows = await c.source.query('SELECT token_hash FROM password_resets');
  expect(rows[0].token_hash).toBe(tokenHash(token));
  expect(JSON.stringify(rows)).not.toContain(token);
  expect(JSON.stringify(known)).not.toContain(token);
});
it('consumes reset once, revokes all old sessions and rejects expired tokens', async () => {
  const token = new URL(sent[0].link).hash.slice(7);
  const old = (
    await call('post', '/auth/login')
      .send({ email: user.email, password: 'test-password-only-123' })
      .expect(200)
  ).body;
  for (const length of [7, 129]) {
    await call('post', '/auth/password-reset/confirm')
      .send({ token, password: 'a'.repeat(length) })
      .expect(400);
  }
  const results = await Promise.all([
    call('post', '/auth/password-reset/confirm').send({
      token,
      password: 'new-pass',
    }),
    call('post', '/auth/password-reset/confirm').send({
      token,
      password: 'new-pass',
    }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
  await call('get', '/users/me', user).expect(401);
  await call('post', '/auth/refresh')
    .send({ refreshToken: old.refreshToken })
    .expect(401);
  await call('post', '/auth/login')
    .send({ email: user.email, password: 'test-password-only-123' })
    .expect(401);
  await call('post', '/auth/login')
    .send({ email: user.email, password: 'new-pass' })
    .expect(200);
  await c.source.query(
    "UPDATE password_reset_requests SET requested_at=now()-interval '2 minutes'",
  );
  const expired = await reset(user.email);
  await c.source.query(
    "UPDATE password_resets SET expires_at=now()-interval '1 second'",
  );
  await call('post', '/auth/password-reset/confirm')
    .send({ token: expired, password: 'another-password-123' })
    .expect(400);
});
it('serves a reset page without token-bearing query links, third party assets or insecure form endpoints', async () => {
  const page = await request(c.http).get('/reset-password').expect(200);
  expect(page.headers['content-security-policy']).toContain(
    "frame-ancestors 'none'",
  );
  expect(page.headers['referrer-policy']).toBe('no-referrer');
  expect(page.headers['cache-control']).toBe('no-store');
  expect(page.text.match(/minlength="8" maxlength="128"/g)).toHaveLength(2);
  expect(page.text).toContain('8~128자');
  expect(page.text).toContain('location.hash');
  expect(page.text).toContain('history.replaceState');
  expect(page.text).toContain('/api/v1/auth/password-reset/confirm');
});
it('serves both public legal drafts outside the API without changing authentication routes', async () => {
  for (const kind of ['terms', 'privacy']) {
    const page = await request(c.http).get(`/legal/${kind}`).expect(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['content-security-policy']).toContain(
      "default-src 'none'",
    );
    expect(page.text).toContain('시행일: 확정 전');
    expect(page.text).toContain('draft-2026-11-19');
  }
  await request(c.http).get('/api/v1/auth/options').expect(200);
});
it('can establish a password for a Google account and hides failed mail delivery', async () => {
  const g = (
    await call('post', '/auth/google')
      .send(
        await googleBody('password-sub', 'google-password@example.test', {
          consents,
        }),
      )
      .expect(200)
  ).body;
  const token = await reset(g.user.email);
  await call('post', '/auth/password-reset/confirm')
    .send({ token, password: 'google-password-only-123' })
    .expect(204);
  const login = (
    await call('post', '/auth/login')
      .send({ email: g.user.email, password: 'google-password-only-123' })
      .expect(200)
  ).body;
  expect(
    (await call('get', '/users/me/auth-methods', { token: login.accessToken }))
      .body,
  ).toEqual({ passwordEnabled: true, googleLinked: true });
  const failure = await c.user('mailfailure');
  failMail = true;
  try {
    const r = await call('post', '/auth/password-reset/requests')
      .send({ email: failure.email })
      .expect(202);
    await flush();
    expect(r.body.accepted).toBe(true);
    expect(
      await c.source.query(
        'SELECT token_hash FROM password_resets WHERE user_id=$1',
        [failure.id],
      ),
    ).toEqual([]);
  } finally {
    failMail = false;
  }
});
