import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { ContentModule } from '../content/content.module.js';
import { PlayController } from './play.controller.js';
import { PlayService } from './play.service.js';
@Module({
  imports: [AuthModule, FamilyModule, ContentModule],
  controllers: [PlayController],
  providers: [PlayService],
})
export class PlayModule {}
