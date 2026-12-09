import { it, expect } from '@jest/globals';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { hashPassword } from '../dist/auth/password.js';

const audience = '123-qa.apps.googleusercontent.com';
const account = {
  email: 'existing@example.test',
  displayName: '기존 보호자',
  password: 'test-password-only-123',
};
const documents = ['terms', 'privacy'].map((id) => ({
  id,
  title: id,
  version: 'qa-1',
  url: `https://example.test/${id}`,
  required: true,
}));

it('keeps existing email and Google login available when public mode closes only new registration', async () => {
  const tokens = new Map();
  const c = await createApiContext('publicpolicy', {
    config: {
      AUTH_REQUIRE_POLICY_DOCUMENTS: 'true',
      GOOGLE_CLIENT_IDS: audience,
    },
    googleIdentity: {
      async verify(token) {
        return tokens.get(token);
      },
    },
  });
  const call = (m, p) => request(c.http)[m]('/api/v1' + p);
  try {
    const [user] = await c.source.query(
      'INSERT INTO users(email,password_hash,display_name) VALUES($1,$2,$3) RETURNING id',
      [
        account.email,
        await hashPassword(account.password),
        account.displayName,
      ],
    );
    await c.source.query(
      'INSERT INTO google_identities(user_id,subject) VALUES($1,$2)',
      [user.id, 'qa-existing'],
    );
    const options = (await call('get', '/auth/options').expect(200)).body;
    expect(options).toMatchObject({
      googleEnabled: true,
      registrationEnabled: false,
      policies: [],
    });
    await call('post', '/auth/login')
      .send({ email: account.email, password: account.password })
      .expect(200);
    expect(
      (
        await call('post', '/auth/register')
          .send({ ...account, email: 'new@example.test' })
          .expect(503)
      ).body.code,
    ).toBe('POLICY_NOT_CONFIGURED');
    for (const existing of [true, false]) {
      const challenge = (
        await call('post', '/auth/google/challenges').expect(201)
      ).body;
      const idToken = 'qa-' + challenge.id;
      tokens.set(idToken, {
        subject: existing ? 'qa-existing' : 'qa-new',
        email: existing ? account.email : 'new-google@example.test',
        name: 'Google 보호자',
        nonce: challenge.nonce,
      });
      const r = await call('post', '/auth/google')
        .send({ challengeId: challenge.id, idToken })
        .expect(existing ? 200 : 503);
      if (existing) expect(r.body.user.id).toBe(user.id);
      else expect(r.body.code).toBe('POLICY_NOT_CONFIGURED');
    }
    expect((await c.source.query('SELECT id FROM users')).length).toBe(1);
  } finally {
    await c.close();
  }
});

it('requires the same published document versions for new email and Google registration in public mode', async () => {
  const tokens = new Map();
  const c = await createApiContext('publishedpolicy', {
    config: {
      AUTH_REQUIRE_POLICY_DOCUMENTS: 'true',
      AUTH_POLICY_DOCUMENTS: JSON.stringify(documents),
      GOOGLE_CLIENT_IDS: audience,
    },
    googleIdentity: {
      async verify(token) {
        return tokens.get(token);
      },
    },
  });
  const call = (m, p) => request(c.http)[m]('/api/v1' + p);
  const consents = documents.map((d) => ({
    policyId: d.id,
    version: d.version,
    accepted: true,
  }));
  try {
    expect(
      (await call('get', '/auth/options').expect(200)).body.registrationEnabled,
    ).toBe(true);
    await call('post', '/auth/register').send(account).expect(400);
    const email = (
      await call('post', '/auth/register')
        .send({ ...account, consents })
        .expect(201)
    ).body;
    const challenge = (
      await call('post', '/auth/google/challenges').expect(201)
    ).body;
    const idToken = 'qa-' + challenge.id;
    tokens.set(idToken, {
      subject: 'qa-new',
      email: 'new-google@example.test',
      name: 'Google 보호자',
      nonce: challenge.nonce,
    });
    await call('post', '/auth/google')
      .send({ idToken, challengeId: challenge.id })
      .expect(400);
    const google = (
      await call('post', '/auth/google')
        .send({ idToken, challengeId: challenge.id, consents })
        .expect(200)
    ).body;
    for (const user of [email, google]) {
      const history = (
        await request(c.http)
          .get('/api/v1/users/me/consents')
          .set('Authorization', `Bearer ${user.accessToken}`)
          .expect(200)
      ).body.items;
      expect(history).toHaveLength(consents.length);
      expect(history.map((h) => [h.policyId, h.version, h.accepted])).toEqual(
        expect.arrayContaining(
          consents.map((h) => [h.policyId, h.version, h.accepted]),
        ),
      );
    }
  } finally {
    await c.close();
  }
});

it('accepts class-project registration without policies and enforces the 8 to 128 character password limits', async () => {
  const tokens = new Map();
  const c = await createApiContext('classpolicy', {
    config: { GOOGLE_CLIENT_IDS: audience },
    googleIdentity: {
      async verify(token) {
        return tokens.get(token);
      },
    },
  });
  try {
    const call = (m, p) => request(c.http)[m]('/api/v1' + p);
    expect((await call('get', '/auth/options').expect(200)).body).toMatchObject(
      { registrationEnabled: true, policies: [] },
    );
    for (const length of [7, 129])
      await call('post', '/auth/register')
        .send({ ...account, password: 'a'.repeat(length) })
        .expect(400);
    const user = (
      await call('post', '/auth/register')
        .send({ ...account, password: 'a'.repeat(8) })
        .expect(201)
    ).body;
    await call('post', '/auth/login')
      .send({ email: account.email, password: 'a'.repeat(8) })
      .expect(200);
    const maximum = {
      ...account,
      email: 'maximum@example.test',
      password: 'a'.repeat(128),
    };
    await call('post', '/auth/register').send(maximum).expect(201);
    await call('post', '/auth/login')
      .send({ email: maximum.email, password: maximum.password })
      .expect(200);
    for (const length of [7, 129]) {
      await call('post', '/auth/login')
        .send({ email: account.email, password: 'a'.repeat(length) })
        .expect(400);
    }
    expect(
      (
        await request(c.http)
          .get('/api/v1/users/me/consents')
          .set('Authorization', `Bearer ${user.accessToken}`)
          .expect(200)
      ).body.items,
    ).toEqual([]);
    const challenge = (
      await call('post', '/auth/google/challenges').expect(201)
    ).body;
    const idToken = 'qa-' + challenge.id;
    tokens.set(idToken, {
      subject: 'qa-eight-character-password',
      email: account.email,
      name: account.displayName,
      nonce: challenge.nonce,
    });
    const authenticated = (method, path) =>
      call(method, path).set('Authorization', `Bearer ${user.accessToken}`);
    for (const length of [7, 129]) {
      await authenticated('post', '/users/me/google')
        .send({
          idToken,
          challengeId: challenge.id,
          password: 'a'.repeat(length),
        })
        .expect(400);
      await authenticated('delete', '/users/me')
        .send({ confirm: true, password: 'a'.repeat(length) })
        .expect(400);
    }
    await authenticated('post', '/users/me/google')
      .send({ idToken, challengeId: challenge.id, password: 'a'.repeat(8) })
      .expect(200);
    await authenticated('delete', '/users/me')
      .send({ confirm: true, password: 'a'.repeat(8) })
      .expect(202);
    await authenticated('get', '/users/me').expect(401);
  } finally {
    await c.close();
  }
});
