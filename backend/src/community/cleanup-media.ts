import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { MediaService } from '../media/media.service.js';
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: false,
});
try {
  const result = await app.get(MediaService).cleanupPublicCopies();
  console.log(JSON.stringify(result));
  if (result.remaining) process.exitCode = 2;
} finally {
  await app.close();
}
