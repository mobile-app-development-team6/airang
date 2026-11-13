import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { audioAddressWarning } from './config/env.validation.js';
import { configureApp } from './configure-app.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  // Closes the database cleanly when the process is asked to stop.
  app.enableShutdownHooks();
  const config = app.get(ConfigService);
  const warning = audioAddressWarning(
    config.getOrThrow<string>('AUDIO_PUBLIC_BASE_URL'),
  );
  if (warning) new Logger('Bootstrap').warn(warning);
  await app.listen(config.getOrThrow<number>('PORT'));
}
await bootstrap();
