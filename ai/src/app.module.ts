import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AudioModule } from './audio/audio.module.js';
import { ServiceKeyGuard } from './auth/service-key.guard.js';
import { AiExceptionFilter } from './common/ai-exception.filter.js';
import { validateEnvironment } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { ShortStoriesModule } from './short-stories/short-stories.module.js';
import { StoryJobsModule } from './story-jobs/story-jobs.module.js';
import { VoicesModule } from './voices/voices.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    DatabaseModule,
    HealthModule,
    AudioModule,
    VoicesModule,
    StoryJobsModule,
    ShortStoriesModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AiExceptionFilter },
    // Global: every route needs the service key unless marked @Public().
    { provide: APP_GUARD, useClass: ServiceKeyGuard },
  ],
})
export class AppModule {}
