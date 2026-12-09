import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { ChildrenService } from './children.service.js';
import {
  CreateChildDto,
  CreateSupplyDto,
  UpdateChildDto,
  UpdateSupplyDto,
} from './children.dto.js';
@ApiTags('children-supplies')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('families/:familyId')
export class ChildrenController {
  constructor(
    @Inject(ChildrenService) private readonly service: ChildrenService,
  ) {}
  @Get('children') children(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
  ) {
    return this.service.listChildren(f, p.user.id);
  }
  @Get('children/:id') child(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getChild(f, id, p.user.id);
  }
  @Post('children') create(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() body: CreateChildDto,
  ) {
    return this.service.createChild(f, p.user.id, body);
  }
  @Patch('children/:id') update(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateChildDto,
  ) {
    return this.service.updateChild(f, id, p.user.id, body);
  }
  @Delete('children/:id') @HttpCode(204) remove(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deleteChild(f, id, p.user.id);
  }
  @Get('supplies') supplies(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
  ) {
    return this.service.listSupplies(f, p.user.id);
  }
  @Post('supplies') supplyCreate(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() body: CreateSupplyDto,
  ) {
    return this.service.createSupply(f, p.user.id, body);
  }
  @Patch('supplies/:id') supplyUpdate(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateSupplyDto,
  ) {
    return this.service.updateSupply(f, id, p.user.id, body);
  }
  @Delete('supplies/:id') @HttpCode(204) supplyRemove(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deleteSupply(f, id, p.user.id);
  }
}
