import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { audioAddressProblem } from './audio/audio-address.js';
import { describeError } from './common/ai-exception.filter.js';
import { configureApp } from './configure-app.js';

// Work that runs after a request was answered has nobody to report to. Left
// alone, one rejected promise there ends the process, and on a host without a
// disk that takes every voice record and every finished sentence with it.
process.on('unhandledRejection', (reason) => {
  new Logger('Process').error(`Unhandled rejection: ${describeError(reason)}`);
});

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  // Closes the database cleanly when the process is asked to stop.
  app.enableShutdownHooks();
  const config = app.get(ConfigService);
  const problem = audioAddressProblem(
    config.getOrThrow<string>('AUDIO_PUBLIC_BASE_URL'),
  );
  if (problem) {
    // Said at the start, so nobody has to make a story to find out.
    new Logger('Bootstrap').warn(
      config.getOrThrow<boolean>('ALLOW_LOCAL_AUDIO_LINKS')
        ? `${problem} ALLOW_LOCAL_AUDIO_LINKS is on: story audio is made, but the backend will refuse its links (INVALID_RESPONSE). See docs/backend-integration.md`
        : `${problem} Story jobs are refused until then, before any sentence is made. See docs/backend-integration.md`,
    );
  }
  await app.listen(config.getOrThrow<number>('PORT'));
}
await bootstrap();
