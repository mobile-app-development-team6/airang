import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from './auth.guard.js';
import type { Principal } from './auth.service.js';
import { AuthService } from './auth.service.js';
import { PoliciesService } from './policies.service.js';
import { RecoveryService } from './recovery.service.js';
import {
  ConsentSubmissionDto,
  GoogleLinkDto,
  GoogleLoginDto,
  ResetPasswordDto,
  ResetRequestDto,
} from './recovery.dto.js';
@ApiTags('auth')
@Controller()
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 10, ttl: 60000 } })
export class IdentityController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PoliciesService) private readonly policies: PoliciesService,
    @Inject(RecoveryService) private readonly recovery: RecoveryService,
  ) {}
  @Get('auth/options') @Header('Cache-Control', 'no-store') options() {
    return this.policies.options();
  }
  @Post('auth/google/challenges') challenge() {
    return this.auth.challenge();
  }
  @Post('auth/google') @HttpCode(200) google(@Body() b: GoogleLoginDto) {
    return this.auth.googleLogin(b);
  }
  @Post('users/me/google')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  link(@CurrentPrincipal() p: Principal, @Body() b: GoogleLinkDto) {
    return this.auth.linkGoogle(p.user.id, b);
  }
  @Get('users/me/auth-methods')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  methods(@CurrentPrincipal() p: Principal) {
    return this.auth.methods(p.user.id);
  }
  @Get('users/me/consents')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  consents(@CurrentPrincipal() p: Principal) {
    return this.policies.list(p.user.id);
  }
  @Post('users/me/consents')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  consent(@CurrentPrincipal() p: Principal, @Body() b: ConsentSubmissionDto) {
    return this.policies.update(p.user.id, b.consents);
  }
  @Post('auth/password-reset/requests') @HttpCode(202) reset(
    @Body() b: ResetRequestDto,
  ) {
    return this.recovery.request(b.email);
  }
  @Post('auth/password-reset/confirm') @HttpCode(204) confirm(
    @Body() b: ResetPasswordDto,
  ) {
    return this.recovery.confirm(b.token, b.password);
  }
}
