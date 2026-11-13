import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module.js';
import { VoiceProviderModule } from '../provider/voice-provider.module.js';
import { VoicesController } from './voices.controller.js';
import { VoicesService } from './voices.service.js';

@Module({
  imports: [VoiceProviderModule, AudioModule],
  controllers: [VoicesController],
  providers: [VoicesService],
  exports: [VoicesService],
})
export class VoicesModule {}
