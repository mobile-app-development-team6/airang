import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ApiExceptionFilter } from './common/api-exception.filter.js';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { DatabaseModule } from './database/database.module.js';
import { AuthModule } from './auth/auth.module.js';
import { FamilyModule } from './family/family.module.js';
import { ChildrenModule } from './children/children.module.js';
import { ContentModule } from './content/content.module.js';
import { ProfileModule } from './profile/profile.module.js';
import { MediaModule } from './media/media.module.js';
import { PlayModule } from './play/play.module.js';
import { ActivitiesModule } from './activities/activities.module.js';
import { OutingsModule } from './outings/outings.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { StoriesModule } from './stories/stories.module.js';
import { VoicesModule } from './voices/voices.module.js';
import { StoryJobsModule } from './story-jobs/story-jobs.module.js';
import { StoryPlaybackModule } from './story-playback/story-playback.module.js';
import { AccountsModule } from './accounts/accounts.module.js';
import { CommunityModule } from './community/community.module.js';
import { HostedCleanupService } from './hosted-cleanup.service.js';

@Module({
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    HostedCleanupService,
  ],
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    DatabaseModule,
    AuthModule,
    FamilyModule,
    ChildrenModule,
    ContentModule,
    ProfileModule,
    MediaModule,
    PlayModule,
    ActivitiesModule,
    OutingsModule,
    ReportsModule,
    StoriesModule,
    VoicesModule,
    StoryJobsModule,
    StoryPlaybackModule,
    AccountsModule,
    CommunityModule,
    HealthModule,
  ],
})
export class AppModule {}
