import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { documentApi } from './openapi/document.js';
import { registerResetPage } from './auth/reset-page.js';
import { registerLegalPages } from './legal/legal-pages.js';
import { ControlCharacterPipe } from './common/validators.js';
export function configureApi(app: INestApplication) {
  const config = app.get(ConfigService);
  const origins = config.getOrThrow<string>('CORS_ORIGINS');
  app.setGlobalPrefix('api/v1');
  registerResetPage(app);
  registerLegalPages(app);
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
