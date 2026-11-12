import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { ContentModule } from '../content/content.module.js';
import { StoriesController } from './stories.controller.js';
import { StoriesService } from './stories.service.js';
@Module({
  imports: [AuthModule, FamilyModule, ContentModule],
  controllers: [StoriesController],
  providers: [StoriesService],
  exports: [StoriesService],
})
export class StoriesModule {}
