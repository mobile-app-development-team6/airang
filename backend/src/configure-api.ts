import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { Express } from 'express';
import { securityHeaders } from './common/security-headers.js';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { documentApi } from './openapi/document.js';
import { registerResetPage } from './auth/reset-page.js';
import { registerLegalPages } from './legal/legal-pages.js';
import { registerGoogleBrowserPages } from './auth/google-browser.pages.js';
import { ControlCharacterPipe } from './common/validators.js';
export function configureApi(app: INestApplication) {
  const config = app.get(ConfigService);
  const origins = config.getOrThrow<string>('CORS_ORIGINS');
  const express = app.getHttpAdapter().getInstance() as Express;
  express.disable('x-powered-by');
  // Behind a reverse proxy every request arrives from the proxy's address, so
  // rate limits keyed by req.ip are shared by all users. TRUST_PROXY names how
  // many proxies in front may be believed; 0 keeps the socket address.
  const proxies = config.get<number>('TRUST_PROXY') ?? 0;
  if (proxies > 0) express.set('trust proxy', proxies);
  // Registered before any route so that pages served outside the controllers get them too.
  app.use(securityHeaders(config.get('NODE_ENV') === 'production'));
  app.setGlobalPrefix('api/v1');
  registerResetPage(app);
  registerLegalPages(app);
  registerGoogleBrowserPages(app);
  app.useGlobalPipes(
    new ControlCharacterPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableCors({
    origin: origins ? origins.split(',').map((value) => value.trim()) : false,
  });
  if (config.getOrThrow<boolean>('SWAGGER_ENABLED')) {
    const document = documentApi(
      SwaggerModule.createDocument(
        app,
        new DocumentBuilder()
          .setTitle('AIRANG Backend API')
          .setVersion('1.0')
          .addBearerAuth()
          .build(),
      ),
      {
        aiMode: config.getOrThrow<string>('AI_ADAPTER'),
        publicSharing: config.get<string>('PUBLIC_SHARING_ENABLED') === 'true',
      },
    );
    SwaggerModule.setup('api/docs', app, document, {
      customSiteTitle: 'AIRANG API 연동 문서',
      swaggerOptions: {
        filter: true,
        displayRequestDuration: true,
        defaultModelsExpandDepth: -1,
        persistAuthorization: false,
      },
    });
    return document;
  }
  return undefined;
}
