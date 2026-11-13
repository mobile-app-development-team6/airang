import type { NestExpressApplication } from '@nestjs/platform-express';

/** Shared by main.ts and the e2e tests so both run the same HTTP setup. */
export function configureApp(app: NestExpressApplication): void {
  // The backend's AI_BASE_URL ends with /v1/.
  app.setGlobalPrefix('v1');
  app.disable('x-powered-by');
}
