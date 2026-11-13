import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * A voice sample arrives as Base64 inside JSON. The backend sends at most
 * 16,777,216 characters of it, so the default 100kb limit is far too small.
 */
export const JSON_BODY_LIMIT = '18mb';

/** Shared by main.ts and the e2e tests so both run the same HTTP setup. */
export function configureApp(app: NestExpressApplication): void {
  // The backend's AI_BASE_URL ends with /v1/.
  app.setGlobalPrefix('v1');
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
}
