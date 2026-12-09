import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/database.js';
import { VoiceProviderModule } from '../provider/voice-provider.module.js';
import { AudioCache } from './audio-cache.js';
import { AUDIO_STORAGE, LocalAudioStorage } from './audio-storage.js';
import { AudioUrlSigner } from './audio-url.js';
import { AudioController } from './audio.controller.js';
import { SentenceAudioService } from './sentence-audio.service.js';

@Module({
  imports: [VoiceProviderModule],
  controllers: [AudioController],
  providers: [
    {
      provide: AUDIO_STORAGE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new LocalAudioStorage(config.getOrThrow<string>('AI_AUDIO_DIR')),
    },
    {
      provide: AudioCache,
      inject: [DATABASE, AUDIO_STORAGE],
      useFactory: (db: Database, storage: LocalAudioStorage) =>
        new AudioCache(db, storage),
    },
    {
      provide: AudioUrlSigner,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new AudioUrlSigner(
          config.getOrThrow<string>('AUDIO_PUBLIC_BASE_URL'),
          config.getOrThrow<string>('AI_SERVICE_KEY'),
          config.getOrThrow<number>('AUDIO_URL_TTL_SECONDS'),
        ),
    },
    SentenceAudioService,
  ],
  exports: [AudioCache, AudioUrlSigner, SentenceAudioService],
})
export class AudioModule {}
