import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { VoicesService } from './voices.service.js';
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const result = await app.get(VoicesService).processPendingDeletions();
  console.log(result);
  if (result.remaining > 0) process.exitCode = 2;
} finally {
  await app.close();
}
