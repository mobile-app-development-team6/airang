import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { readGoogleBrowserSettings } from './google-browser.settings.js';
export const GOOGLE_BROWSER_OAUTH = Symbol('GOOGLE_BROWSER_OAUTH');
export interface GoogleBrowserOAuth {
  exchange(code: string): Promise<string>;
}
/**
 * What may be written about a failed Google step: this API's own error code,
 * Google's `error` identifier, the HTTP status, the error class and a system
 * or database code. Never a message or the request: they can carry the
 * authorization code, the client secret or a token.
 */
export function googleFailure(error: unknown): string {
  const failure = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    driverError?: { code?: unknown };
    response?: { status?: unknown; code?: unknown; data?: { error?: unknown } };
  };
  const word = (value: unknown, pattern: RegExp) =>
    typeof value === 'string' && pattern.test(value) ? value : undefined;
  const status = failure.response?.status;
  return [
    `reason=${word(failure.response?.code, /^[A-Z_]{1,60}$/) ?? 'none'}`,
    `error=${word(failure.response?.data?.error, /^[a-z_]{1,40}$/) ?? 'none'}`,
    `http=${typeof status === 'number' && Number.isInteger(status) ? status : 'none'}`,
    `type=${word(failure.name, /^[A-Za-z0-9_]{1,60}$/) ?? 'unknown'}`,
    `code=${word(failure.driverError?.code ?? failure.code, /^[A-Za-z0-9_]{1,40}$/) ?? 'none'}`,
  ].join(' ');
}
@Injectable()
export class GoogleBrowserCodeExchange implements GoogleBrowserOAuth {
  private readonly logger = new Logger(GoogleBrowserCodeExchange.name);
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
    } catch (error) {
      // Never propagate Gaxios errors containing the authorization code or secret.
      this.logger.warn(`Google code exchange failed | ${googleFailure(error)}`);
      throw new ServiceUnavailableException({
        code: 'GOOGLE_OAUTH_CONFIGURATION',
        message: 'Google authorization could not be completed; restart sign-in',
      });
    }
  }
}
