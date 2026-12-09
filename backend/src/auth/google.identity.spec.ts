import { generateKeyPairSync, createSign } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { GoogleTokenVerifier } from './google.identity.js';
import { PoliciesService } from './policies.service.js';
import { authSettings } from './auth.settings.js';
describe('Google signature and policy configuration', () => {
  const audience = '123-test.apps.googleusercontent.com';
  it('verifies signatures, audience, issuer, expiry, email verification and nonce with the official verifier', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const verifier = new GoogleTokenVerifier({
      settings: { googleClientIds: [audience] },
    } as PoliciesService);
    const client = Reflect.get(verifier, 'client') as OAuth2Client;
    // Only certificate retrieval is stubbed; the official cryptographic and claim checks run.
    client.getFederatedSignonCertsAsync = async () =>
      ({
        certs: {
          local: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        },
        format: 'PEM',
      }) as Awaited<ReturnType<OAuth2Client['getFederatedSignonCertsAsync']>>;
    const now = Math.floor(Date.now() / 1000);
    const base = {
      iss: 'https://accounts.google.com',
      aud: audience,
      sub: 'subject',
      email: 'parent@example.test',
      email_verified: true,
      nonce: 'nonce',
      iat: now,
      exp: now + 300,
    };
    const token = (patch: Record<string, unknown> = {}) => {
      const data = [
        { alg: 'RS256', kid: 'local' },
        { ...base, ...patch },
      ]
        .map((v) => Buffer.from(JSON.stringify(v)).toString('base64url'))
        .join('.');
      return (
        data +
        '.' +
        createSign('RSA-SHA256')
          .update(data)
          .sign(privateKey)
          .toString('base64url')
      );
    };
    expect(await verifier.verify(token())).toMatchObject({
      subject: 'subject',
      email: 'parent@example.test',
      nonce: 'nonce',
    });
    expect(await verifier.verify(token(), audience)).toMatchObject({
      subject: 'subject',
    });
    await expect(
      verifier.verify(token({ azp: 'different-client' }), audience),
    ).rejects.toMatchObject({ response: { code: 'GOOGLE_TOKEN_INVALID' } });
    await expect(
      verifier.verify(token(), '123-other.apps.googleusercontent.com'),
    ).rejects.toMatchObject({ response: { code: 'GOOGLE_TOKEN_INVALID' } });
    for (const patch of [
      { aud: 'other' },
      { iss: 'https://attacker.example.test' },
      { iat: now - 7200, exp: now - 3600 },
      { email_verified: false },
      { nonce: undefined },
    ])
      await expect(verifier.verify(token(patch))).rejects.toMatchObject({
        response: { code: 'GOOGLE_TOKEN_INVALID' },
      });
    const signed = token();
    await expect(
      verifier.verify(signed.slice(0, -10) + 'abcdefghij'),
    ).rejects.toMatchObject({ response: { code: 'GOOGLE_TOKEN_INVALID' } });
  });
  it('does not fabricate production consent or publish partial/non-HTTPS settings', () => {
    expect(authSettings({ NODE_ENV: 'production' }).registrationEnabled).toBe(
      true,
    );
    for (const env of [
      { GOOGLE_CLIENT_IDS: 'bad' },
      { MAIL_PROVIDER: 'resend' },
      { AUTH_POLICY_DOCUMENTS: '{}' },
      {
        AUTH_POLICY_DOCUMENTS: JSON.stringify([
          {
            id: 'terms',
            title: 'terms',
            version: '1',
            required: true,
            url: 'http://example.test',
          },
        ]),
      },
    ])
      expect(() => authSettings(env)).toThrow();
  });
});
