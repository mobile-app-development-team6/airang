import {
  ConflictException,
  Injectable,
  UnauthorizedException,
  Inject,
  ServiceUnavailableException,
  BadRequestException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type {
  LoginDto,
  RegisterDto,
  TokenResponse,
  UserResponse,
} from './auth.dto.js';
import { hashPassword, verifyPassword } from './password.js';
import { PoliciesService } from './policies.service.js';
import { GOOGLE_IDENTITY } from './google.identity.js';
import type { GoogleIdentity, GoogleClaims } from './google.identity.js';
import type { GoogleLoginDto, GoogleLinkDto } from './recovery.dto.js';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash?: string;
  password_enabled?: boolean;
}
export interface Principal {
  user: UserResponse;
  sessionId: string;
}
/** A wrong e-mail, password or re-confirmation. Never used for a token. */
const unauthorized = () =>
  new UnauthorizedException({
    code: 'INVALID_CREDENTIALS',
    message: 'Invalid or expired credentials',
  });
/**
 * An access or refresh token that is malformed, expired, revoked or replaced.
 * Kept apart from INVALID_CREDENTIALS so a client can tell "sign in again"
 * from "the password you just typed is wrong".
 */
const invalidToken = () =>
  new UnauthorizedException({
    code: 'INVALID_TOKEN',
    message: 'Invalid or expired token',
  });
/**
 * How long after a rotation the token it consumed is honoured once more. A
 * client whose refresh response was lost sends the same token again; without
 * this it would be treated as a replay and signed out. The cost: a stolen
 * refresh token replayed within this window of the owner's own refresh gets a
 * pair too. The pair it replaces stays recorded, so the session is still
 * revoked as soon as either side presents a replaced token.
 */
const REFRESH_REUSE_GRACE_SECONDS = 30;
export const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const userResponse = (row: UserRow): UserResponse => ({
  id: row.id,
  email: row.email,
  displayName: row.display_name,
});

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(PoliciesService) private readonly policies: PoliciesService,
    @Inject(GOOGLE_IDENTITY) private readonly googleIdentity: GoogleIdentity,
  ) {}
  private tokens() {
    const accessToken = randomBytes(32).toString('base64url');
    const refreshToken = randomBytes(32).toString('base64url');
    return {
      accessToken,
      refreshToken,
      accessHash: tokenHash(accessToken),
      refreshHash: tokenHash(refreshToken),
    };
  }
  private async issue(
    manager: EntityManager,
    user: UserRow,
  ): Promise<TokenResponse> {
    const [current] = await manager.query(
      'SELECT id,email,display_name FROM users WHERE id=$1 FOR SHARE',
      [user.id],
    );
    if (!current) throw unauthorized();
    const tokens = this.tokens();
    await manager.query(
      `INSERT INTO auth_sessions(user_id,access_hash,refresh_hash,access_expires_at,refresh_expires_at)
      VALUES ($1,$2,$3,now()+interval '15 minutes',now()+interval '30 days')`,
      [user.id, tokens.accessHash, tokens.refreshHash],
    );
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: 900,
      user: userResponse(current),
    };
  }
  async register(input: RegisterDto): Promise<TokenResponse> {
    this.policies.requireRegistration();
    const hash = await hashPassword(input.password);
    try {
      return await this.db.transaction(async (manager) => {
        const [user] = (await manager.query(
          `INSERT INTO users(email,password_hash,display_name) VALUES ($1,$2,$3) RETURNING id,email,display_name`,
          [input.email, hash, input.displayName],
        )) as UserRow[];
        await this.policies.record(manager, user!.id, input.consents);
        return this.issue(manager, user!);
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'EMAIL_EXISTS',
          message: 'Email is already registered',
        });
      throw error;
    }
  }
  async login(input: LoginDto): Promise<TokenResponse> {
    const [user] = (await this.db.query(
      'SELECT id,email,display_name,password_hash,password_enabled FROM users WHERE email=$1',
      [input.email],
    )) as UserRow[];
    // Perform the same expensive derivation when the account does not exist.
    const dummyHash =
      'scrypt-v1$00000000000000000000000000000000$' + '0'.repeat(128);
    const valid = await verifyPassword(
      input.password,
      user?.password_hash ?? dummyHash,
    );
    if (!user || !valid || !user.password_enabled) throw unauthorized();
    return this.db.transaction(async (manager) => {
      const [current] = await manager.query(
        'SELECT password_hash,password_enabled FROM users WHERE id=$1 FOR SHARE',
        [user.id],
      );
      if (
        !current?.password_enabled ||
        current.password_hash !== user.password_hash
      )
        throw unauthorized();
      return this.issue(manager, user);
    });
  }
  async authenticate(token: string): Promise<Principal> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalidToken();
    const [row] = (await this.db.query(
      `SELECT s.id AS session_id,u.id,u.email,u.display_name
      FROM auth_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.access_hash=$1 AND s.revoked_at IS NULL AND s.access_expires_at>now() AND s.refresh_expires_at>now()`,
      [tokenHash(token)],
    )) as (UserRow & { session_id: string })[];
    if (!row) throw invalidToken();
    return { user: userResponse(row), sessionId: row.session_id };
  }
  async refresh(token: string): Promise<TokenResponse> {
    const result = await this.db.transaction(
      async (manager): Promise<TokenResponse | null> => {
        const hash = tokenHash(token);
        const [session] = (await manager.query(
          `SELECT s.id,s.user_id,s.revoked_at,s.refresh_expires_at FROM auth_sessions s WHERE refresh_hash=$1 FOR UPDATE`,
          [hash],
        )) as {
          id: string;
          user_id: string;
          revoked_at: Date | null;
          refresh_expires_at: Date;
        }[];
        const rotate = async (sessionId: string, userId: string) => {
          const tokens = this.tokens();
          await manager.query(
            `UPDATE auth_sessions SET access_hash=$1,refresh_hash=$2,access_expires_at=now()+interval '15 minutes' WHERE id=$3`,
            [tokens.accessHash, tokens.refreshHash, sessionId],
          );
          const [user] = (await manager.query(
            'SELECT id,email,display_name FROM users WHERE id=$1',
            [userId],
          )) as UserRow[];
          return {
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            expiresIn: 900,
            user: userResponse(user!),
          };
        };
        if (!session) {
          const [used] = (await manager.query(
            'SELECT session_id FROM consumed_refresh_tokens WHERE token_hash=$1',
            [hash],
          )) as { session_id: string }[];
          if (!used) return null;
          const [live] = (await manager.query(
            'SELECT id,user_id,refresh_hash FROM auth_sessions WHERE id=$1 AND revoked_at IS NULL AND refresh_expires_at>now() FOR UPDATE',
            [used.session_id],
          )) as { id: string; user_id: string; refresh_hash: string }[];
          // Checked under the session lock: only the token of the latest
          // rotation, and only shortly after it, is a lost response.
          const [retry] = live
            ? await manager.query(
                `SELECT 1 FROM consumed_refresh_tokens c WHERE c.token_hash=$1 AND c.consumed_at>now()-interval '${REFRESH_REUSE_GRACE_SECONDS} seconds'
                AND c.consumed_at=(SELECT max(consumed_at) FROM consumed_refresh_tokens WHERE session_id=c.session_id)`,
                [hash],
              )
            : [];
          if (live && retry) {
            // The pair issued by that rotation never arrived. It is recorded
            // as long consumed, so presenting it later is a replay at once.
            await manager.query(
              "INSERT INTO consumed_refresh_tokens(token_hash,session_id,consumed_at) VALUES ($1,$2,'epoch')",
              [live.refresh_hash, live.id],
            );
            return rotate(live.id, live.user_id);
          }
          await manager.query(
            'UPDATE auth_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL',
            [used.session_id],
          );
          return null; // Commit replay revocation before returning 401.
        }
        if (session.revoked_at || session.refresh_expires_at <= new Date())
          return null;
        await manager.query(
          'INSERT INTO consumed_refresh_tokens(token_hash,session_id) VALUES ($1,$2)',
          [hash, session.id],
        );
        return rotate(session.id, session.user_id);
      },
    );
    if (!result) throw invalidToken();
    return result;
  }
  async logout(sessionId: string): Promise<void> {
    await this.db.query(
      'UPDATE auth_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL',
      [sessionId],
    );
  }
  async challenge() {
    if (!this.policies.settings.googleClientIds.length)
      throw new ServiceUnavailableException({
        code: 'GOOGLE_NOT_CONFIGURED',
        message: 'Google is not configured',
      });
    const nonce = randomBytes(32).toString('base64url');
    await this.db.query('DELETE FROM google_challenges WHERE expires_at<now()');
    const [row] = await this.db.query(
      'INSERT INTO google_challenges(nonce_hash) VALUES($1) RETURNING id,expires_at AS "expiresAt"',
      [tokenHash(nonce)],
    );
    return { ...row, nonce };
  }
  private async consume(m: EntityManager, id: string, claims: GoogleClaims) {
    const rows = await m.query(
      'WITH changed AS (UPDATE google_challenges SET consumed_at=now() WHERE id=$1 AND nonce_hash=$2 AND consumed_at IS NULL AND expires_at>now() RETURNING id) SELECT * FROM changed',
      [id, tokenHash(claims.nonce)],
    );
    if (!rows.length)
      throw new UnauthorizedException({
        code: 'GOOGLE_CHALLENGE_INVALID',
        message: 'Google challenge expired or used',
      });
  }
  async googleLogin(input: GoogleLoginDto) {
    const claims = await this.googleIdentity.verify(input.idToken);
    // Only a new account needs the placeholder hash. Deriving it costs seconds
    // on a small host, so a returning user is not made to wait for it. The
    // caller has already proved the Google identity, so timing reveals nothing
    // they could not ask for. It stays outside the transaction when possible.
    const unusedPassword = () =>
      hashPassword(randomBytes(48).toString('base64url'));
    const known = await this.db.query(
      'SELECT 1 FROM google_identities WHERE subject=$1',
      [claims.subject],
    );
    let unknownPassword = known.length ? undefined : await unusedPassword();
    try {
      return await this.db.transaction(async (m) => {
        await this.consume(m, input.challengeId, claims);
        return this.finishGoogleLogin(
          m,
          claims,
          input.consents,
          unknownPassword,
        );
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'GOOGLE_ACCOUNT_CONFLICT',
          message: 'Account changed; restart Google sign-in',
        });
      throw e;
    }
  }
  /** Shared account lookup/registration/session path for verified native and browser identities. */
  async finishGoogleLogin(
    m: EntityManager,
    claims: GoogleClaims,
    consents?: GoogleLoginDto['consents'],
    unknownPassword?: string,
  ) {
    let [user]: UserRow[] = await m.query(
      'SELECT u.id,u.email,u.display_name FROM google_identities g JOIN users u ON u.id=g.user_id WHERE g.subject=$1',
      [claims.subject],
    );
    if (!user) {
      this.policies.requireRegistration();
      const existing = await m.query('SELECT id FROM users WHERE email=$1', [
        claims.email,
      ]);
      if (existing.length)
        throw new ConflictException({
          code: 'GOOGLE_LINK_REQUIRED',
          message: 'Sign in to the existing account before linking Google',
        });
      // The identity was unlinked between the check above and this transaction.
      unknownPassword ??= await hashPassword(
        randomBytes(48).toString('base64url'),
      );
      [user] = await m.query(
        'INSERT INTO users(email,password_hash,display_name,password_enabled) VALUES($1,$2,$3,false) RETURNING id,email,display_name',
        [claims.email, unknownPassword, claims.name],
      );
      await this.policies.record(m, user!.id, consents);
      await m.query(
        'INSERT INTO google_identities(user_id,subject) VALUES($1,$2)',
        [user!.id, claims.subject],
      );
    }
    return this.issue(m, user!);
  }
  async linkGoogle(userId: string, input: GoogleLinkDto, sessionId?: string) {
    if (
      input.googleReauthToken &&
      (input.idToken !== undefined || input.challengeId !== undefined)
    )
      throw new BadRequestException({
        code: 'REAUTH_REQUIRED',
        message: 'Use one Google authentication method',
      });
    const nativeClaims = input.googleReauthToken
      ? undefined
      : await this.googleIdentity.verify(input.idToken!);
    try {
      return await this.db.transaction(async (m) => {
        const claims =
          nativeClaims ??
          (await this.consumeBrowserReauth(
            m,
            userId,
            sessionId,
            input.googleReauthToken!,
            'link',
          ));
        const [user] = await m.query(
          'SELECT email,password_hash,password_enabled FROM users WHERE id=$1 FOR UPDATE',
          [userId],
        );
        if (
          !user?.password_enabled ||
          !(await verifyPassword(input.password, user.password_hash))
        )
          throw unauthorized();
        if (user.email !== claims.email)
          throw new BadRequestException({
            code: 'GOOGLE_EMAIL_MISMATCH',
            message: 'Use the same email as the signed-in account',
          });
        if (nativeClaims) await this.consume(m, input.challengeId!, claims);
        const rows = await m.query(
          'SELECT subject,user_id FROM google_identities WHERE user_id=$1 OR subject=$2 FOR UPDATE',
          [userId, claims.subject],
        );
        if (
          rows.some(
            (r: { subject: string; user_id: string }) =>
              r.subject !== claims.subject || r.user_id !== userId,
          )
        )
          throw new ConflictException({
            code: 'GOOGLE_ACCOUNT_CONFLICT',
            message: 'Google identity is already linked',
          });
        if (!rows.length)
          await m.query(
            'INSERT INTO google_identities(user_id,subject) VALUES($1,$2)',
            [userId, claims.subject],
          );
        return { linked: true };
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'GOOGLE_ACCOUNT_CONFLICT',
          message: 'Google identity is already linked',
        });
      throw e;
    }
  }
  async methods(userId: string) {
    const [row] = await this.db.query(
      'SELECT password_enabled AS "passwordEnabled",EXISTS(SELECT 1 FROM google_identities WHERE user_id=$1) AS "googleLinked" FROM users WHERE id=$1',
      [userId],
    );
    // The account behind this session is gone; no password was checked here.
    if (!row) throw invalidToken();
    return row;
  }
  async reauthenticate(
    userId: string,
    input: {
      password?: string;
      idToken?: string;
      challengeId?: string;
      googleReauthToken?: string;
    },
    sessionId?: string,
  ) {
    if (input.googleReauthToken !== undefined) {
      if (
        input.password !== undefined ||
        input.idToken !== undefined ||
        input.challengeId !== undefined
      )
        throw new BadRequestException({
          code: 'REAUTH_REQUIRED',
          message: 'Use one reauthentication method',
        });
      await this.db.transaction(async (m) => {
        const claims = await this.consumeBrowserReauth(
          m,
          userId,
          sessionId,
          input.googleReauthToken!,
          'delete',
        );
        const rows = await m.query(
          'SELECT 1 FROM google_identities WHERE user_id=$1 AND subject=$2',
          [userId, claims.subject],
        );
        if (!rows.length) throw unauthorized();
      });
      return;
    }
    if (input.password !== undefined && !input.idToken) {
      const [user] = await this.db.query(
        'SELECT password_hash,password_enabled FROM users WHERE id=$1',
        [userId],
      );
      if (
        !user?.password_enabled ||
        !(await verifyPassword(input.password, user.password_hash))
      )
        throw unauthorized();
      return;
    }
    if (input.idToken && input.challengeId && input.password === undefined) {
      const claims = await this.googleIdentity.verify(input.idToken);
      await this.db.transaction(async (m) => {
        const rows = await m.query(
          'SELECT user_id FROM google_identities WHERE user_id=$1 AND subject=$2',
          [userId, claims.subject],
        );
        if (!rows.length) throw unauthorized();
        await this.consume(m, input.challengeId!, claims);
      });
      return;
    }
    throw new BadRequestException({
      code: 'REAUTH_REQUIRED',
      message: 'Use password or a fresh Google challenge and ID token',
    });
  }
  private async consumeBrowserReauth(
    m: EntityManager,
    userId: string,
    sessionId: string | undefined,
    token: string,
    purpose: 'link' | 'delete',
  ): Promise<GoogleClaims> {
    if (!sessionId) throw unauthorized();
    const [proof] = await m.query(
      `WITH changed AS (UPDATE google_browser_reauth p SET consumed_at=now()
      WHERE token_hash=$1 AND p.user_id=$2 AND p.session_id=$3 AND purpose=$4 AND consumed_at IS NULL AND expires_at>now()
      AND EXISTS(SELECT 1 FROM auth_sessions s WHERE s.id=p.session_id AND s.user_id=p.user_id AND s.revoked_at IS NULL AND s.access_expires_at>now() AND s.refresh_expires_at>now())
      RETURNING google_subject,google_email,google_name) SELECT * FROM changed`,
      [tokenHash(token), userId, sessionId, purpose],
    );
    if (!proof)
      throw new UnauthorizedException({
        code: 'GOOGLE_CHALLENGE_INVALID',
        message:
          'Google reauthentication expired, used or belongs to another session',
      });
    return {
      subject: proof.google_subject,
      email: proof.google_email,
      name: proof.google_name,
      nonce: '',
    };
  }
}
