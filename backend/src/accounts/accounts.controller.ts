import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { AccountsService } from './accounts.service.js';
import { DeleteAccountDto } from './accounts.dto.js';
@ApiTags('accounts')
@Controller()
export class AccountsController {
  constructor(
    @Inject(AccountsService) private readonly service: AccountsService,
  ) {}
  @Delete('users/me')
  @HttpCode(202)
  @ApiBearerAuth()
  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  remove(@CurrentPrincipal() p: Principal, @Body() b: DeleteAccountDto) {
    return this.service.request(p.user.id, b, p.sessionId);
  }
  @Get('account-deletions/:id')
  @ApiHeader({ name: 'X-Deletion-Receipt', required: true })
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-deletion-receipt') receipt = '',
  ) {
    return this.service.status(id, receipt);
  }
}
