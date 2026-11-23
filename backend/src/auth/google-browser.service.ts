import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import type { OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuthService, tokenHash } from './auth.service.js';
import type { Principal } from './auth.service.js';
import { GOOGLE_IDENTITY } from './google.identity.js';
import type { GoogleIdentity } from './google.identity.js';
import { GOOGLE_BROWSER_OAUTH, googleFailure } from './google-browser.oauth.js';
import type { GoogleBrowserOAuth } from './google-browser.oauth.js';
import { readGoogleBrowserSettings } from './google-browser.settings.js';
import type {
  GoogleBrowserExchangeDto,
  GoogleBrowserStartDto,
} from './google-browser.dto.js';
type Attempt = {
  id: string;
  nonce_hash: string;
  code_challenge: string;
  app_state: string;
  purpose: 'login' | 'link' | 'delete';
  user_id: string | null;
  session_id: string | null;
  expires_at: Date;
  handoff_expires_at: Date;
  handoff_consumed_at: Date | null;
  google_subject: string | null;
  google_email: string | null;
  google_name: string | null;
};
const opaque = () => randomBytes(32).toString('base64url');
const invalid = (code = 'GOOGLE_CHALLENGE_INVALID') =>
  new UnauthorizedException({
    code,
    message: 'Restart Google browser sign-in',
  });
@Injectable()
export class GoogleBrowserService implements OnModuleInit, OnModuleDestroy {
  private readonly settings;
  private timer?: ReturnType<typeof setInterval>;
  private purging = false;
  private readonly logger = new Logger(GoogleBrowserService.name);
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ConfigService) config: ConfigService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(GOOGLE_IDENTITY) private readonly identity: GoogleIdentity,
    @Inject(GOOGLE_BROWSER_OAUTH) private readonly oauth: GoogleBrowserOAuth,
  ) {
    this.settings = readGoogleBrowserSettings(config);
  }
  onModuleInit() {
    if (!this.settings.enabled) return;
    this.timer = setInterval(
      () =>
        void this.purge().catch(() =>
          this.logger.warn('Expired browser authentication cleanup failed'),
        ),
      60000,
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private configured() {
    if (!this.settings.enabled)
      throw new ServiceUnavailableException({
        code: 'GOOGLE_NOT_CONFIGURED',
        message: 'Google browser sign-in is not configured',
      });
  }
  async purge() {
    if (this.purging) return;
    this.purging = true;
    try {
      await this.db.query(
        'DELETE FROM google_browser_attempts WHERE expires_at<=now()',
      );
      await this.db.query(
        'DELETE FROM google_browser_reauth WHERE expires_at<=now() OR consumed_at IS NOT NULL',
      );
      await this.db
        .query(`UPDATE google_browser_attempts SET google_subject=NULL,google_email=NULL,google_name=NULL
        WHERE handoff_expires_at<=now() AND google_subject IS NOT NULL`);
    } finally {
      this.purging = false;
    }
  }
  async start(input: GoogleBrowserStartDto, principal?: Principal) {
    this.configured();
    if (input.purpose !== 'login' && !principal)
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Sign in before Google reauthentication',
      });
    if (input.purpose === 'login' && principal)
      throw new BadRequestException({
        code: 'GOOGLE_RESTART_REQUIRED',
        message: 'Use a signed-out login flow',
      });
    await this.purge();
    const state = opaque(),
      nonce = opaque();
    await this.db.query(
      `INSERT INTO google_browser_attempts(state_hash,nonce_hash,code_challenge,app_state,purpose,user_id,session_id) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        tokenHash(state),
        tokenHash(nonce),
        input.codeChallenge,
        input.appState,
        input.purpose,
        principal?.user.id ?? null,
        principal?.sessionId ?? null,
      ],
    );
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: this.settings.clientId,
      redirect_uri: this.settings.callbackUrl,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      prompt: 'select_account',
    }).toString();
    return { authorizationUrl: url.href, expiresIn: 600 };
  }
  /** The fixed address that opens the app; safe to show in a page. */
  get appReturnUrl() {
    return this.settings.returnUrl;
  }
  private returnToApp(appState: string, key: 'code' | 'error', value: string) {
    const url = new URL(this.settings.returnUrl);
    url.search = new URLSearchParams({
      state: appState,
      [key]: value,
    }).toString();
    return url.href;
  }
  async callback(query: Record<string, unknown>) {
    this.configured();
    if (
      typeof query.state !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(query.state)
    ) {
      this.logger.warn(
        'Google callback refused | reason=state-missing-or-malformed',
      );
      throw invalid();
    }
    // Claim the callback before doing network IO; a replay must never exchange again.
    const [attempt]: Attempt[] = await this.db.query(
      `WITH changed AS (
      UPDATE google_browser_attempts SET callback_consumed_at=now()
      WHERE state_hash=$1 AND callback_consumed_at IS NULL AND expires_at>now() RETURNING *) SELECT * FROM changed`,
      [tokenHash(query.state)],
    );
    if (!attempt) {
      this.logger.warn(
        'Google callback refused | reason=state-unknown-expired-or-used',
      );
      throw invalid();
    }
    // Traces carry the purpose, the step and an identifier of the failure;
    // never the state, a code, a token or anything about the account.
    const failed = (detail: string) =>
      this.logger.warn(
        `Google callback failed | purpose=${attempt.purpose} ${detail}`,
      );
    if (query.error !== undefined) {
      const error =
        typeof query.error === 'string' && /^[a-z_]{1,40}$/.test(query.error)
          ? query.error
          : 'other';
      // A person closing the Google screen is not a fault worth a warning.
      if (error === 'access_denied')
        this.logger.log(
          `Google callback cancelled | purpose=${attempt.purpose}`,
        );
      else failed(`step=google error=${error}`);
      return this.returnToApp(
        attempt.app_state,
        'error',
        query.error === 'access_denied'
          ? 'access_denied'
          : query.error === 'login_required'
            ? 'login_required'
            : 'GOOGLE_CREDENTIAL_FAILED',
      );
    }
    if (
      typeof query.code !== 'string' ||
      !query.code.length ||
      query.code.length > 4096 ||
      query.code
        .split('')
        .some((c) => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)
    ) {
      failed('step=google reason=code-missing-or-malformed');
      return this.returnToApp(
        attempt.app_state,
        'error',
        'GOOGLE_CHALLENGE_INVALID',
      );
    }
    let step = 'exchange';
    try {
      const token = await this.oauth.exchange(query.code);
      step = 'verify';
      const claims = await this.identity.verify(token, this.settings.clientId);
      step = 'nonce';
      if (tokenHash(claims.nonce) !== attempt.nonce_hash)
        throw invalid('GOOGLE_TOKEN_INVALID');
      step = 'store';
      const code = opaque();
      const rows = await this.db.query(
        `WITH changed AS (UPDATE google_browser_attempts SET
        handoff_hash=$1,handoff_expires_at=LEAST(expires_at,now()+interval '2 minutes'),google_subject=$2,google_email=$3,google_name=$4
        WHERE id=$5 AND expires_at>now() RETURNING id) SELECT * FROM changed`,
        [
          tokenHash(code),
          claims.subject,
          claims.email,
          claims.name,
          attempt.id,
        ],
      );
      if (!rows.length) throw invalid();
      return this.returnToApp(attempt.app_state, 'code', code);
    } catch (error) {
      failed(`step=${step} ${googleFailure(error)}`);
      const response =
        error &&
        typeof error === 'object' &&
        'getResponse' in error &&
        typeof error.getResponse === 'function'
          ? error.getResponse()
          : null;
      const code =
        response && typeof response === 'object' && 'code' in response
          ? response.code
          : '';
      return this.returnToApp(
        attempt.app_state,
        'error',
        code === 'GOOGLE_TOKEN_INVALID'
          ? 'GOOGLE_TOKEN_INVALID'
          : code === 'GOOGLE_CHALLENGE_INVALID'
            ? 'GOOGLE_CHALLENGE_INVALID'
            : 'GOOGLE_OAUTH_CONFIGURATION',
      );
    }
  }
  async exchange(input: GoogleBrowserExchangeDto, principal?: Principal) {
    this.configured();
    try {
      return await this.db.transaction(async (m) => {
        const [attempt]: Attempt[] = await m.query(
          'SELECT * FROM google_browser_attempts WHERE handoff_hash=$1 FOR UPDATE',
          [tokenHash(input.code)],
        );
        if (!attempt) throw invalid();
        const proof = createHash('sha256')
          .update(input.codeVerifier, 'ascii')
          .digest('base64url');
        if (
          !timingSafeEqual(
            Buffer.from(proof),
            Buffer.from(attempt.code_challenge),
          )
        )
          throw invalid('GOOGLE_PKCE_INVALID');
        if (attempt.handoff_consumed_at)
          throw invalid('GOOGLE_BROWSER_CODE_USED');
        if (
          attempt.handoff_expires_at <= new Date() ||
          attempt.expires_at <= new Date()
        )
          throw invalid('GOOGLE_BROWSER_CODE_EXPIRED');
        if (
          !attempt.google_subject ||
          !attempt.google_email ||
          !attempt.google_name
        )
          throw invalid();
        if (
          attempt.purpose !== 'login' &&
          (!principal ||
            principal.user.id !== attempt.user_id ||
            principal.sessionId !== attempt.session_id)
        )
          throw invalid();
        if (attempt.purpose === 'login' && principal) throw invalid();
        const claims = {
          subject: attempt.google_subject,
          email: attempt.google_email,
          name: attempt.google_name,
          nonce: '',
        };
        let result;
        if (attempt.purpose === 'login') {
          // Consent failures roll back the transaction, keeping the short-lived code
          // usable for a consent-completion retry. No account/session is issued yet.
          result = await this.auth.finishGoogleLogin(m, claims, input.consents);
        } else {
          const [session] = await m.query(
            `SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND access_expires_at>now() AND refresh_expires_at>now() FOR SHARE`,
            [principal!.sessionId, principal!.user.id],
          );
          if (!session) throw invalid();
          if (attempt.purpose === 'link') {
            if (principal!.user.email !== claims.email)
              throw new BadRequestException({
                code: 'GOOGLE_EMAIL_MISMATCH',
                message: 'Use the email of the signed-in account',
              });
          } else {
            const linked = await m.query(
              'SELECT 1 FROM google_identities WHERE user_id=$1 AND subject=$2',
              [principal!.user.id, claims.subject],
            );
            if (!linked.length) throw invalid();
          }
          const token = opaque();
          await m.query(
            `INSERT INTO google_browser_reauth(token_hash,user_id,session_id,purpose,google_subject,google_email,google_name) VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [
              tokenHash(token),
              principal!.user.id,
              principal!.sessionId,
              attempt.purpose,
              claims.subject,
              claims.email,
              claims.name,
            ],
          );
          result = {
            reauthToken: token,
            expiresIn: 120,
            purpose: attempt.purpose,
          };
        }
        await m.query(
          'UPDATE google_browser_attempts SET handoff_consumed_at=now(),google_subject=NULL,google_email=NULL,google_name=NULL WHERE id=$1',
          [attempt.id],
        );
        return result;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'GOOGLE_ACCOUNT_CONFLICT',
          message: 'Account changed; restart Google sign-in',
        });
      throw error;
    }
  }
}
