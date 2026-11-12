import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyController, InviteController } from './family.controller.js';
import { FamilyService } from './family.service.js';
@Module({
  imports: [AuthModule],
  controllers: [FamilyController, InviteController],
  providers: [FamilyService],
  exports: [FamilyService],
})
export class FamilyModule {}
