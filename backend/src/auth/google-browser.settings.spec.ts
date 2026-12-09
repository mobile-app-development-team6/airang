import { describe, expect, it } from 'vitest';
import { googleBrowserSettings } from './google-browser.settings.js';
const id = '123-test.apps.googleusercontent.com';
const env = {
  GOOGLE_CLIENT_IDS: id,
  GOOGLE_BROWSER_CLIENT_ID: id,
  GOOGLE_BROWSER_CLIENT_SECRET: 'synthetic-only-secret',
  GOOGLE_BROWSER_CALLBACK_URL:
    'https://example.test/api/v1/auth/google/browser/callback',
  GOOGLE_BROWSER_RETURN_URL: 'https://example.test/auth/google/return',
  GOOGLE_BROWSER_ANDROID_SHA256: Array(32).fill('AB').join(':'),
};
describe('Browser Google server-only settings', () => {
  it('keeps existing auth operational and browser mode off until all required settings exist', () => {
    expect(googleBrowserSettings({}).enabled).toBe(false);
    expect(googleBrowserSettings(env).enabled).toBe(true);
    for (const key of [
      'GOOGLE_BROWSER_CLIENT_SECRET',
      'GOOGLE_BROWSER_CALLBACK_URL',
      'GOOGLE_BROWSER_RETURN_URL',
      'GOOGLE_BROWSER_ANDROID_SHA256',
    ])
      expect(googleBrowserSettings({ ...env, [key]: '' }).enabled).toBe(false);
  });
  it('rejects unsafe redirects, client mismatches, injected credentials and unverified certificate formats', () => {
    for (const change of [
      {
        GOOGLE_BROWSER_CALLBACK_URL:
          'http://example.test/api/v1/auth/google/browser/callback',
      },
      { GOOGLE_BROWSER_RETURN_URL: 'https://evil.test/auth/google/return' },
      {
        GOOGLE_BROWSER_RETURN_URL:
          'https://example.test/auth/google/return?next=https://evil.test',
      },
      {
        GOOGLE_BROWSER_RETURN_URL:
          'https://example.test/auth/google/return#fragment',
      },
      {
        GOOGLE_BROWSER_RETURN_URL:
          'https://user:password@example.test/auth/google/return',
      },
      {
        GOOGLE_BROWSER_CALLBACK_URL: 'https://example.test/auth/google/return',
      },
      { GOOGLE_BROWSER_CLIENT_ID: '123-other.apps.googleusercontent.com' },
      { GOOGLE_BROWSER_CLIENT_SECRET: 'secret\r\nheader' },
      { GOOGLE_BROWSER_ANDROID_SHA256: 'not-a-sha256' },
      { GOOGLE_BROWSER_ANDROID_PACKAGE: 'not a package' },
    ])
      expect(() => googleBrowserSettings({ ...env, ...change })).toThrow();
  });
});
