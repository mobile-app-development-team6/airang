import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { PoliciesService } from './policies.service.js';
export const GOOGLE_IDENTITY = Symbol('GOOGLE_IDENTITY');
export interface GoogleClaims {
  subject: string;
  email: string;
  name: string;
  nonce: string;
}
export interface GoogleIdentity {
  verify(idToken: string, expectedAudience?: string): Promise<GoogleClaims>;
}
@Injectable()
export class GoogleTokenVerifier implements GoogleIdentity {
  private readonly client = new OAuth2Client({
    transporterOptions: { timeout: 8000, retry: false },
  });
  constructor(
    @Inject(PoliciesService) private readonly policies: PoliciesService,
  ) {}
  async verify(
    idToken: string,
    expectedAudience?: string,
  ): Promise<GoogleClaims> {
    const audience = expectedAudience
      ? [expectedAudience]
      : this.policies.settings.googleClientIds;
    if (!audience.length)
      throw new ServiceUnavailableException({
        code: 'GOOGLE_NOT_CONFIGURED',
        message: 'Google sign-in is not configured',
      });
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience });
      const p = ticket.getPayload();
      if (
        !p?.sub ||
        p.sub.length > 255 ||
        p.email_verified !== true ||
        !p.email ||
        p.email.length > 254 ||
        !p.nonce ||
        typeof p.nonce !== 'string' ||
        (expectedAudience && p.azp !== undefined && p.azp !== expectedAudience)
      )
        throw new Error();
      return {
        subject: p.sub,
        email: p.email.trim().toLowerCase(),
        name: (p.name ?? '보호자').trim().slice(0, 80) || '보호자',
        nonce: p.nonce,
      };
    } catch {
      throw new UnauthorizedException({
        code: 'GOOGLE_TOKEN_INVALID',
        message: 'Invalid Google identity token',
      });
    }
  }
}
