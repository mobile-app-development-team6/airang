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
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { ProfileService } from './profile.service.js';
import {
  FavoritesQueryDto,
  UpdateProfileDto,
  UpdateSettingsDto,
  ExtendedProfileDto,
} from './profile.dto.js';
@ApiTags('profile')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('users/me')
export class ProfileController {
  constructor(
    @Inject(ProfileService) private readonly service: ProfileService,
  ) {}
  @Get('profile') extended(@CurrentPrincipal() p: Principal) {
    return this.service.profile(p.user.id);
  }
  @Patch('profile') updateExtended(
    @CurrentPrincipal() p: Principal,
    @Body() b: ExtendedProfileDto,
  ) {
    return this.service.profile(p.user.id, b);
  }
  @Patch() profile(
    @CurrentPrincipal() p: Principal,
    @Body() body: UpdateProfileDto,
  ) {
    return this.service.update(p.user.id, body.displayName);
  }
  @Get('settings') settings(@CurrentPrincipal() p: Principal) {
    return this.service.settings(p.user.id);
  }
  @Patch('settings') updateSettings(
    @CurrentPrincipal() p: Principal,
    @Body() body: UpdateSettingsDto,
  ) {
    return this.service.updateSettings(p.user.id, body);
  }
  @Get('favorites') favorites(
    @CurrentPrincipal() p: Principal,
    @Query() query: FavoritesQueryDto,
  ) {
    return this.service.favorites(p.user.id, query);
  }
  @Put('favorites/:id') @HttpCode(204) add(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.addFavorite(p.user.id, id);
  }
  @Get('favorites/:id')
  @Header('Cache-Control', 'private, no-store')
  favoriteStatus(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.favoriteStatus(p.user.id, id);
  }
  @Delete('favorites/:id') @HttpCode(204) remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeFavorite(p.user.id, id);
  }
}
