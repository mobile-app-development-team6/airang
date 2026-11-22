import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { readGoogleBrowserSettings } from './google-browser.settings.js';
export const GOOGLE_BROWSER_OAUTH = Symbol('GOOGLE_BROWSER_OAUTH');
export interface GoogleBrowserOAuth {
  exchange(code: string): Promise<string>;
}
@Injectable()
export class GoogleBrowserCodeExchange implements GoogleBrowserOAuth {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}
  async exchange(code: string) {
    const settings = readGoogleBrowserSettings(this.config);
    try {
      const client = new OAuth2Client({
        clientId: settings.clientId,
        clientSecret: settings.clientSecret,
        redirectUri: settings.callbackUrl,
        transporterOptions: { timeout: 8000, retry: false },
      });
      const result = await client.getToken({
        code,
        redirect_uri: settings.callbackUrl,
      });
      if (!result.tokens.id_token) throw new Error();
      return result.tokens.id_token;
    } catch {
      // Never propagate Gaxios errors containing the authorization code or secret.
      throw new ServiceUnavailableException({
        code: 'GOOGLE_OAUTH_CONFIGURATION',
        message: 'Google authorization could not be completed; restart sign-in',
      });
    }
  }
}
