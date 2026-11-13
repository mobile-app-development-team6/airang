import { Module } from '@nestjs/common';
import { VoiceProviderModule } from '../provider/voice-provider.module.js';
import { HealthController } from './health.controller.js';

@Module({ imports: [VoiceProviderModule], controllers: [HealthController] })
export class HealthModule {}
