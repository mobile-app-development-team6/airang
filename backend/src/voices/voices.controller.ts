import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { RegisterVoiceDto } from './voices.dto.js';
import { VoicesService } from './voices.service.js';
@ApiTags('voices')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class VoicesController {
  constructor(@Inject(VoicesService) private readonly service: VoicesService) {}
  @Post('families/:familyId/voices')
  @HttpCode(202)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  register(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() body: RegisterVoiceDto,
  ) {
    return this.service.register(f, p.user.id, body);
  }
  @Get('families/:familyId/voices') list(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
  ) {
    return this.service.list(f, p.user.id);
  }
  @Get('voices/:id') get(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(id, p.user.id);
  }
  @Post('voices/:id/retry')
  @HttpCode(202)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  retry(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.retry(id, p.user.id);
  }
  @Delete('voices/:id') remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(id, p.user.id);
  }
}
