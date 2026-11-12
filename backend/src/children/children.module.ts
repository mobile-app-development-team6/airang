import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FamilyModule } from '../family/family.module.js';
import { ChildrenController } from './children.controller.js';
import { ChildrenService } from './children.service.js';
@Module({
  imports: [AuthModule, FamilyModule],
  controllers: [ChildrenController],
  providers: [ChildrenService],
})
export class ChildrenModule {}
