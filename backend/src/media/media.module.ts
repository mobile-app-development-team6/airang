import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { MediaController } from './media.controller.js';
import { MediaService } from './media.service.js';
import { ConfigService } from '@nestjs/config';
import { MediaStorage, createMediaStorage } from './media.storage.js';
@Module({
  imports: [AuthModule, FamilyModule],
  controllers: [MediaController],
  providers: [
    MediaService,
    {
      provide: MediaStorage,
      inject: [ConfigService],
      useFactory: createMediaStorage,
    },
  ],
  exports: [MediaService],
})
export class MediaModule {}
