import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ContentModule } from '../content/content.module.js';
import { TransitController } from './transit.controller.js';
import { HttpTransitProvider } from './http-transit.provider.js';
import { TransitService } from './transit.service.js';
import { TRANSIT_PROVIDER } from './transit.types.js';
@Module({
  imports: [AuthModule, ContentModule],
  controllers: [TransitController],
  providers: [
    TransitService,
    { provide: TRANSIT_PROVIDER, useClass: HttpTransitProvider },
  ],
  exports: [TransitService],
})
export class TransitModule {}
