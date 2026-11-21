import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Header,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { FamilyService } from './family.service.js';
import {
  AcceptInviteDto,
  CreateFamilyDto,
  CreateInviteDto,
  MemberRoleDto,
  InviteQueryDto,
} from './family.dto.js';

@ApiTags('families')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('families')
export class FamilyController {
  constructor(@Inject(FamilyService) private readonly service: FamilyService) {}
  @Post() create(
    @CurrentPrincipal() p: Principal,
    @Body() body: CreateFamilyDto,
  ) {
    return this.service.create(p.user.id, body);
  }
  @Get() list(@CurrentPrincipal() p: Principal) {
    return this.service.list(p.user.id);
  }
  @Get(':familyId') get(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(id, p.user.id);
  }
  @Post(':familyId/invites') invite(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) id: string,
    @Body() body: CreateInviteDto,
  ) {
    return this.service.invite(id, p.user.id, body.idempotencyKey, body.role);
  }
  @Get(':familyId/invites')
  @Header('Cache-Control', 'private, no-store')
  invites(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) id: string,
    @Query() q: InviteQueryDto,
  ) {
    return this.service.invites(id, p.user.id, q);
  }
  @Get(':familyId/invites/:inviteId')
  @Header('Cache-Control', 'private, no-store')
  inviteStatus(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) id: string,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
  ) {
    return this.service.inviteStatus(id, inviteId, p.user.id);
  }
  @Delete(':familyId/invites/:inviteId') @HttpCode(204) revoke(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) id: string,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
  ) {
    return this.service.revoke(id, inviteId, p.user.id);
  }
  @Patch(':familyId/members/:userId') @HttpCode(204) role(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) target: string,
    @Body() body: MemberRoleDto,
  ) {
    return this.service.changeMember(id, target, p.user.id, body.role);
  }
  @Delete(':familyId/members/:userId') @HttpCode(204) remove(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) target: string,
  ) {
    return this.service.changeMember(id, target, p.user.id, null);
  }
}
@ApiTags('families')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('invites')
export class InviteController {
  constructor(@Inject(FamilyService) private readonly service: FamilyService) {}
  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  preview(@CurrentPrincipal() p: Principal, @Body() body: AcceptInviteDto) {
    return this.service.preview(p.user.id, body.token);
  }
  @Post('accept') @HttpCode(200) accept(
    @CurrentPrincipal() p: Principal,
    @Body() body: AcceptInviteDto,
  ) {
    return this.service.accept(p.user.id, body.token);
  }
}
