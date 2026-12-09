import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { CommunityService } from './community.service.js';
@ApiTags('community')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class CommunityController {
  constructor(
    @Inject(CommunityService) private readonly service: CommunityService,
  ) {}
  @Get('families/:familyId/review-policy') policy(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
  ) {
    return this.service.policy(f, p.user.id);
  }
  @Get('reviews/:id/preview') preview(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.preview(id, p.user.id);
  }
}
