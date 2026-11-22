import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { ContentModule } from '../content/content.module.js';
import { ActivitiesModule } from '../activities/activities.module.js';
import { OutingsController } from './outings.controller.js';
import { OutingsService } from './outings.service.js';
import { FamilyFavoritesService } from './favorites.service.js';
import { TransitModule } from '../transit/transit.module.js';
@Module({
  imports: [
    AuthModule,
    FamilyModule,
    ContentModule,
    ActivitiesModule,
    TransitModule,
  ],
  controllers: [OutingsController],
  providers: [OutingsService, FamilyFavoritesService],
})
export class OutingsModule {}
