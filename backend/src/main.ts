import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { configureApi } from './configure-api.js';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  configureApi(app);
  app.enableShutdownHooks();

  await app.listen(config.getOrThrow<number>('PORT'), '0.0.0.0');
}
await bootstrap();
