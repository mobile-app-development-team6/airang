import { createHmac, timingSafeEqual } from 'node:crypto';
import { AUDIO_FILE_NAME } from './audio-storage.js';

export interface SignedAudioUrl {
  audioUrl: string;
  /** ISO 8601. The URL stops working at this time. */
  expiresAt: string;
}

/**
 * Makes and checks links to audio files. A link carries its own expiry and a
 * signature, so the player needs no service key and a leaked link dies soon.
 */
export class AudioUrlSigner {
  /** Where players reach the audio route, without a trailing slash. */
  readonly baseUrl: string;
  private readonly secret: Buffer;

  constructor(
    baseUrl: string,
    serviceKey: string,
    private readonly ttlSeconds: number,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    // A separate key for links, so a signature never reveals the service key itself.
    this.secret = createHmac('sha256', serviceKey)
      .update('airang-ai:audio-url:v1')
      .digest();
  }

  private signature(fileName: string, expires: number): Buffer {
    return createHmac('sha256', this.secret)
      .update(`${fileName}\n${expires}`)
      .digest();
  }

  sign(fileName: string, nowMs: number = Date.now()): SignedAudioUrl {
    if (!AUDIO_FILE_NAME.test(fileName)) {
      throw new Error('invalid audio file name');
    }
    const expires = Math.floor(nowMs / 1000) + this.ttlSeconds;
    const signature = this.signature(fileName, expires).toString('base64url');
    return {
      audioUrl: `${this.baseUrl}/audio/${fileName}?expires=${expires}&signature=${signature}`,
      expiresAt: new Date(expires * 1000).toISOString(),
    };
  }

  /** True only for an unexpired link that this service signed for this file. */
  verify(
    fileName: unknown,
    expires: unknown,
    signature: unknown,
    nowMs: number = Date.now(),
  ): boolean {
    if (
      typeof fileName !== 'string' ||
      typeof expires !== 'string' ||
      typeof signature !== 'string' ||
      !AUDIO_FILE_NAME.test(fileName) ||
      !/^\d{1,12}$/.test(expires)
    ) {
      return false;
    }
    const expiresAt = Number(expires);
    const expected = this.signature(fileName, expiresAt);
    const given = Buffer.from(signature, 'base64url');
    return (
      given.length === expected.length &&
      timingSafeEqual(given, expected) &&
      expiresAt * 1000 > nowMs
    );
  }
}
