import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { MediaService } from './media.service.js';
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const result = await app.get(MediaService).processPendingDeletions(100);
  console.log(JSON.stringify(result));
  if (result.remaining > 0) process.exitCode = 2;
} finally {
  await app.close();
}
