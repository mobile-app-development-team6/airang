import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { AiModule } from '../ai/ai.module.js';
import { MediaModule } from '../media/media.module.js';
import { VoicesController } from './voices.controller.js';
import { VoicesService } from './voices.service.js';
@Module({
  imports: [AuthModule, FamilyModule, AiModule, MediaModule],
  controllers: [VoicesController],
  providers: [VoicesService],
  exports: [VoicesService],
})
export class VoicesModule {}
