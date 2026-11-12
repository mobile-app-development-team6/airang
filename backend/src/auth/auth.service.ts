import {
  ConflictException,
  Injectable,
  UnauthorizedException,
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

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash?: string;
}
export interface Principal {
  user: UserResponse;
  sessionId: string;
}
const unauthorized = () =>
  new UnauthorizedException({
    code: 'INVALID_CREDENTIALS',
    message: 'Invalid or expired credentials',
  });
export const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const userResponse = (row: UserRow): UserResponse => ({
  id: row.id,
  email: row.email,
  displayName: row.display_name,
});

@Injectable()
export class AuthService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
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
    const hash = await hashPassword(input.password);
    try {
      return await this.db.transaction(async (manager) => {
        const [user] = (await manager.query(
          `INSERT INTO users(email,password_hash,display_name) VALUES ($1,$2,$3) RETURNING id,email,display_name`,
          [input.email, hash, input.displayName],
        )) as UserRow[];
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
      'SELECT id,email,display_name,password_hash FROM users WHERE email=$1',
      [input.email],
    )) as UserRow[];
    // Perform the same expensive derivation when the account does not exist.
    const dummyHash =
      'scrypt-v1$00000000000000000000000000000000$' + '0'.repeat(128);
    const valid = await verifyPassword(
      input.password,
      user?.password_hash ?? dummyHash,
    );
    if (!user || !valid) throw unauthorized();
    return this.db.transaction((manager) => this.issue(manager, user));
  }
  async authenticate(token: string): Promise<Principal> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw unauthorized();
    const [row] = (await this.db.query(
      `SELECT s.id AS session_id,u.id,u.email,u.display_name
      FROM auth_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.access_hash=$1 AND s.revoked_at IS NULL AND s.access_expires_at>now() AND s.refresh_expires_at>now()`,
      [tokenHash(token)],
    )) as (UserRow & { session_id: string })[];
    if (!row) throw unauthorized();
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
        if (!session) {
          await manager.query(
            `UPDATE auth_sessions SET revoked_at=now() WHERE id IN (SELECT session_id FROM consumed_refresh_tokens WHERE token_hash=$1)`,
            [hash],
          );
          return null; // Commit replay revocation before returning 401.
        }
        if (session.revoked_at || session.refresh_expires_at <= new Date())
          return null;
        const tokens = this.tokens();
        await manager.query(
          'INSERT INTO consumed_refresh_tokens(token_hash,session_id) VALUES ($1,$2)',
          [hash, session.id],
        );
        await manager.query(
          `UPDATE auth_sessions SET access_hash=$1,refresh_hash=$2,access_expires_at=now()+interval '15 minutes' WHERE id=$3`,
          [tokens.accessHash, tokens.refreshHash, session.id],
        );
        const [user] = (await manager.query(
          'SELECT id,email,display_name FROM users WHERE id=$1',
          [session.user_id],
        )) as UserRow[];
        return {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresIn: 900,
          user: userResponse(user!),
        };
      },
    );
    if (!result) throw unauthorized();
    return result;
  }
  async logout(sessionId: string): Promise<void> {
    await this.db.query(
      'UPDATE auth_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL',
      [sessionId],
    );
  }
}
