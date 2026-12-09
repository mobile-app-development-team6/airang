import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { ReportsService } from './reports.service.js';
import { ReportsController } from './reports.controller.js';
@Module({
  imports: [AuthModule, FamilyModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
