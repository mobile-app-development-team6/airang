import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/service-key.guard.js';
import { AudioCache } from './audio-cache.js';
import { AUDIO_STORAGE } from './audio-storage.js';
import type { LocalAudioStorage } from './audio-storage.js';
import { AudioUrlSigner } from './audio-url.js';

@Controller('audio')
export class AudioController {
  constructor(
    @Inject(AudioUrlSigner) private readonly signer: AudioUrlSigner,
    @Inject(AudioCache) private readonly cache: AudioCache,
    @Inject(AUDIO_STORAGE) private readonly storage: LocalAudioStorage,
  ) {}

  /**
   * Called by the player, not by the backend, so there is no service key.
   * The signature and expiry in the URL are the permission.
   */
  @Public()
  @Get(':fileName')
  serve(
    @Param('fileName') fileName: string,
    @Query('expires') expires: unknown,
    @Query('signature') signature: unknown,
    @Res() response: Response,
  ): void {
    if (!this.signer.verify(fileName, expires, signature)) {
      throw new ForbiddenException({
        code: 'AUDIO_URL_INVALID',
        message: 'Audio link is invalid or has expired',
      });
    }
    // Gone when its voice was deleted, even if the link has not expired yet.
    const cached = this.cache.get(fileName.slice(0, fileName.indexOf('.')));
    if (!cached || cached.fileName !== fileName) {
      throw new NotFoundException({
        code: 'AUDIO_NOT_FOUND',
        message: 'Audio not found',
      });
    }
    const remaining = Math.max(
      0,
      Number(expires) - Math.floor(Date.now() / 1000),
    );
    // `root` keeps the lookup inside the audio folder and allows a dot-folder such as .data.
    response.sendFile(fileName, {
      root: this.storage.directory,
      headers: {
        'Content-Type': cached.contentType,
        'Cache-Control': `private, max-age=${remaining}`,
      },
    });
  }
}
