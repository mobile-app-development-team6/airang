import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, CurrentPrincipal } from '../auth/auth.guard.js';
import type { Principal } from '../auth/auth.service.js';
import { MediaService } from './media.service.js';
import { UploadMediaDto } from './media.dto.js';
import type {} from 'multer';
@ApiTags('media')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class MediaController {
  constructor(@Inject(MediaService) private readonly service: MediaService) {}
  @Post('families/:familyId/media')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 12 * 1024 * 1024,
        files: 1,
        fields: 2,
        parts: 4,
        fieldSize: 200,
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'purpose', 'idempotencyKey'],
      properties: {
        file: { type: 'string', format: 'binary' },
        purpose: { type: 'string', enum: ['image', 'voice', 'recording'] },
        idempotencyKey: { type: 'string', format: 'uuid' },
      },
    },
  })
  upload(
    @CurrentPrincipal() p: Principal,
    @Param('familyId', ParseUUIDPipe) f: string,
    @Body() body: UploadMediaDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.upload(f, p.user.id, body, file);
  }
  @Get('media/:id') @Header('Cache-Control', 'private, no-store') metadata(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.metadata(id, p.user.id);
  }
  @Get('media/:id/content')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async content(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const file = await this.service.content(id, p.user.id);
    return new StreamableFile(file.buffer, {
      type: file.contentType,
      disposition: 'inline',
    });
  }
  @Delete('media/:id') @HttpCode(204) remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(id, p.user.id);
  }
}
