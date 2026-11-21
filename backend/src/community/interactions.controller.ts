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
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import {
  DeleteReviewDto,
  EditReviewDto,
  MyReviewsDto,
} from './interactions.dto.js';
import { ReviewInteractionsService } from './interactions.service.js';
@ApiTags('review-interactions')
@ApiBearerAuth()
@UseGuards(AuthGuard, ThrottlerGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller()
export class ReviewInteractionsController {
  constructor(
    @Inject(ReviewInteractionsService)
    private readonly service: ReviewInteractionsService,
  ) {}
  @Get('reviews/:id/helpful')
  @Header('Cache-Control', 'private, no-store')
  helpfulState(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.helpfulState(id, p.user.id);
  }
  @Put('reviews/:id/helpful') @HttpCode(204) helpful(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.helpful(id, p.user.id);
  }
  @Delete('reviews/:id/helpful') @HttpCode(204) unhelpful(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.unhelpful(id, p.user.id);
  }
  @Patch('reviews/:id') edit(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: EditReviewDto,
  ) {
    return this.service.edit(id, p.user.id, b);
  }
  @Delete('reviews/:id') @HttpCode(204) remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: DeleteReviewDto,
  ) {
    return this.service.remove(id, p.user.id, q.version);
  }
  @Get('users/me/reviews') mine(
    @CurrentPrincipal() p: Principal,
    @Query() q: MyReviewsDto,
  ) {
    return this.service.mine(p.user.id, q);
  }
}
