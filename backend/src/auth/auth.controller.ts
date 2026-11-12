import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthService } from './auth.service.js';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Principal } from './auth.service.js';
import { AuthGuard, CurrentPrincipal } from './auth.guard.js';
import {
  LoginDto,
  RefreshDto,
  RegisterDto,
  TokenResponse,
  UserResponse,
} from './auth.dto.js';

@ApiTags('auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}
  @Post('register')
  @ApiCreatedResponse({ type: TokenResponse })
  register(@Body() body: RegisterDto) {
    return this.auth.register(body);
  }
  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ type: TokenResponse })
  login(@Body() body: LoginDto) {
    return this.auth.login(body);
  }
  @Post('refresh')
  @HttpCode(200)
  @ApiOkResponse({ type: TokenResponse })
  refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body.refreshToken);
  }
  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  logout(@CurrentPrincipal() principal: Principal) {
    return this.auth.logout(principal.sessionId);
  }
}
@ApiTags('users')
@Controller('users')
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class UsersController {
  @Get('me')
  @ApiOkResponse({ type: UserResponse })
  me(@CurrentPrincipal() principal: Principal) {
    return principal.user;
  }
}
