import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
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
import type { Response } from 'express';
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
  /**
   * Photos and sentence recordings are sent with a validator and
   * `private, no-cache`: a reader may keep them, but has to ask again every
   * time, so access is still checked on each use and a copy that is still
   * current costs neither a storage read nor a download. The response is
   * written here because a 304 cannot be returned through the usual path.
   */
  @Get('media/:id/content')
  async content(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-none-match') held: string | undefined,
    @Res() response: Response,
  ) {
    const file = await this.service.download(id, p.user.id, held);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Cache-Control',
      file.validator ? 'private, no-cache' : 'private, no-store',
    );
    if (file.validator) response.setHeader('ETag', file.validator);
    if (!file.buffer) {
      response.status(304).end();
      return;
    }
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('Content-Length', file.buffer.length);
    // Not send(): it would add a validator derived from the bytes, also to the sample.
    response.end(file.buffer);
  }
  @Delete('media/:id') @HttpCode(204) remove(
    @CurrentPrincipal() p: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(id, p.user.id);
  }
}
