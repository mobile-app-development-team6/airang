import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import {
  GoogleBrowserCodeExchange,
  googleFailure,
} from './google-browser.oauth.js';
const settings = {
  GOOGLE_CLIENT_IDS: '123-test.apps.googleusercontent.com',
  GOOGLE_BROWSER_CLIENT_ID: '123-test.apps.googleusercontent.com',
  GOOGLE_BROWSER_CLIENT_SECRET: 'synthetic-server-secret',
  GOOGLE_BROWSER_CALLBACK_URL:
    'https://example.test/api/v1/auth/google/browser/callback',
  GOOGLE_BROWSER_RETURN_URL: 'https://example.test/auth/google/return',
  GOOGLE_BROWSER_ANDROID_SHA256: Array(32).fill('AA').join(':'),
};
afterEach(() => vi.restoreAllMocks());
describe('Google Web authorization code exchange', () => {
  it('uses the official confidential client with the exact registered server redirect', async () => {
    const calls: unknown[] = [];
    vi.spyOn(OAuth2Client.prototype, 'getToken').mockImplementation(function (
      this: OAuth2Client,
      input: unknown,
    ) {
      calls.push(input);
      expect(Reflect.get(this, '_clientId')).toBe(
        settings.GOOGLE_BROWSER_CLIENT_ID,
      );
      expect(Reflect.get(this, '_clientSecret')).toBe(
        settings.GOOGLE_BROWSER_CLIENT_SECRET,
      );
      return Promise.resolve({ tokens: { id_token: 'synthetic-id-token' } });
    } as unknown as OAuth2Client['getToken']);
    const oauth = new GoogleBrowserCodeExchange(new ConfigService(settings));
    expect(await oauth.exchange('synthetic-google-code')).toBe(
      'synthetic-id-token',
    );
    expect(calls).toEqual([
      {
        code: 'synthetic-google-code',
        redirect_uri: settings.GOOGLE_BROWSER_CALLBACK_URL,
      },
    ]);
  });
  it('traces why Google refused the exchange by its error identifier and class, never by a message', async () => {
    const warned = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const oauth = new GoogleBrowserCodeExchange(new ConfigService(settings));
    // The shape google-auth-library rejects with when Google answers 400.
    vi.spyOn(OAuth2Client.prototype, 'getToken').mockRejectedValueOnce(
      Object.assign(new Error('synthetic-server-secret / google-auth-code'), {
        name: 'GaxiosError',
        code: '400',
        config: { data: 'code=google-auth-code' },
        response: {
          status: 400,
          data: {
            error: 'redirect_uri_mismatch',
            error_description: 'google-auth-code',
          },
        },
      }),
    );
    await expect(oauth.exchange('google-auth-code')).rejects.toMatchObject({
      response: { code: 'GOOGLE_OAUTH_CONFIGURATION' },
    });
    expect(warned.mock.calls).toEqual([
      [
        'Google code exchange failed | reason=none error=redirect_uri_mismatch http=400 type=GaxiosError code=400',
      ],
    ]);
    // The same description names this API's own refusals and a database error.
    expect(
      googleFailure(
        new UnauthorizedException({ code: 'GOOGLE_TOKEN_INVALID' }),
      ),
    ).toBe(
      'reason=GOOGLE_TOKEN_INVALID error=none http=none type=UnauthorizedException code=none',
    );
    expect(
      googleFailure(
        Object.assign(new Error('value "google-auth-code" too long'), {
          name: 'QueryFailedError',
          driverError: { code: '22001' },
        }),
      ),
    ).toBe('reason=none error=none http=none type=QueryFailedError code=22001');
    for (const value of [
      { response: { data: { error: 'google-auth-code secret' } } },
      { name: 'synthetic-server-secret / x', code: 'a b' },
      null,
      'google-auth-code',
    ])
      expect(googleFailure(value)).toBe(
        'reason=none error=none http=none type=unknown code=none',
      );
  });
  it('sanitizes library errors containing secrets and rejects missing ID tokens', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const oauth = new GoogleBrowserCodeExchange(new ConfigService(settings));
    const mocked = vi.spyOn(OAuth2Client.prototype, 'getToken');
    mocked.mockRejectedValueOnce(
      new Error('synthetic-server-secret / google-auth-code'),
    );
    const error = await oauth.exchange('google-auth-code').catch((e) => e);
    expect(error.response.code).toBe('GOOGLE_OAUTH_CONFIGURATION');
    expect(JSON.stringify(error)).not.toContain(
      settings.GOOGLE_BROWSER_CLIENT_SECRET,
    );
    expect(JSON.stringify(error)).not.toContain('google-auth-code');
    mocked.mockResolvedValueOnce({
      tokens: { access_token: 'not-an-id-token' },
    } as never);
    await expect(oauth.exchange('other-code')).rejects.toMatchObject({
      response: { code: 'GOOGLE_OAUTH_CONFIGURATION' },
    });
  });
});
