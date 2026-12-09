import type { ConfigService } from '@nestjs/config';
export const googleBrowserEnvironmentKeys = [
  'GOOGLE_BROWSER_CLIENT_ID',
  'GOOGLE_BROWSER_CLIENT_SECRET',
  'GOOGLE_BROWSER_CALLBACK_URL',
  'GOOGLE_BROWSER_RETURN_URL',
  'GOOGLE_BROWSER_ANDROID_PACKAGE',
  'GOOGLE_BROWSER_ANDROID_SHA256',
] as const;
const names = googleBrowserEnvironmentKeys;
export function readGoogleBrowserSettings(config: ConfigService) {
  return googleBrowserSettings(
    Object.fromEntries(
      ['GOOGLE_CLIENT_IDS', ...names].map((k) => [k, config.get(k)]),
    ),
  );
}
export function googleBrowserSettings(env: Record<string, unknown>) {
  const values = Object.fromEntries(
    names.map((name) => {
      const value = env[name] ?? '';
      if (typeof value !== 'string' || /[\r\n]/.test(value))
        throw new Error(`${name} must be a single-line string`);
      return [name, value.trim()];
    }),
  ) as Record<(typeof names)[number], string>;
  const clientId = values.GOOGLE_BROWSER_CLIENT_ID;
  if (
    clientId &&
    !/^\d+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)
  )
    throw new Error(
      'GOOGLE_BROWSER_CLIENT_ID must be a Google Web OAuth client ID',
    );
  const endpoint = (
    name: 'GOOGLE_BROWSER_CALLBACK_URL' | 'GOOGLE_BROWSER_RETURN_URL',
    path: string,
  ) => {
    const value = values[name];
    if (!value) return '';
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`${name} must be an HTTPS endpoint`);
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.port ||
      url.pathname !== path
    )
      throw new Error(
        `${name} must be HTTPS with path ${path}, without credentials, port, query or fragment`,
      );
    return url.href;
  };
  const callbackUrl = endpoint(
    'GOOGLE_BROWSER_CALLBACK_URL',
    '/api/v1/auth/google/browser/callback',
  );
  const returnUrl = endpoint(
    'GOOGLE_BROWSER_RETURN_URL',
    '/auth/google/return',
  );
  if (
    callbackUrl &&
    returnUrl &&
    new URL(callbackUrl).origin !== new URL(returnUrl).origin
  )
    throw new Error(
      'Google browser callback and app return must use the same server origin',
    );
  const packageName = values.GOOGLE_BROWSER_ANDROID_PACKAGE || 'com.airang.app';
  if (!/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName))
    throw new Error('Invalid GOOGLE_BROWSER_ANDROID_PACKAGE');
  const fingerprints = [
    ...new Set(
      values.GOOGLE_BROWSER_ANDROID_SHA256.split(',')
        .map((v) => v.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  if (
    fingerprints.length > 10 ||
    fingerprints.some((v) => !/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(v))
  )
    throw new Error(
      'GOOGLE_BROWSER_ANDROID_SHA256 must be comma-separated SHA-256 certificate fingerprints',
    );
  const nativeClients = env.GOOGLE_CLIENT_IDS ?? '';
  if (typeof nativeClients !== 'string')
    throw new Error('GOOGLE_CLIENT_IDS must be a string');
  const audiences = nativeClients.split(',').map((v) => v.trim());
  if (clientId && !audiences.includes(clientId))
    throw new Error(
      'GOOGLE_BROWSER_CLIENT_ID must also be listed in GOOGLE_CLIENT_IDS',
    );
  return {
    clientId,
    clientSecret: values.GOOGLE_BROWSER_CLIENT_SECRET,
    callbackUrl,
    returnUrl,
    packageName,
    fingerprints,
    enabled: Boolean(
      clientId &&
      values.GOOGLE_BROWSER_CLIENT_SECRET &&
      callbackUrl &&
      returnUrl &&
      fingerprints.length,
    ),
  };
}
