import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { tokenHash } from './auth.service.js';
import { hashPassword } from './password.js';
import { PoliciesService } from './policies.service.js';
import { RESET_MAILER } from './reset.mailer.js';
import type { ResetMailer } from './reset.mailer.js';
@Injectable()
export class RecoveryService implements OnModuleDestroy {
  private readonly pending = new Set<Promise<void>>();
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(PoliciesService) private readonly policies: PoliciesService,
    @Inject(RESET_MAILER) private readonly mailer: ResetMailer,
  ) {}
  private enabled() {
    if (!this.policies.settings.mailEnabled)
      throw new ServiceUnavailableException({
        code: 'PASSWORD_RESET_NOT_CONFIGURED',
        message: 'Password reset email is not configured',
      });
  }
  async request(email: string) {
    this.enabled();
    // This response is identical for unknown, known, throttled and delivery-failed addresses.
    const accepted = {
      accepted: true,
      message:
        '가입된 이메일이라면 재설정 안내를 요청했습니다. 도착하지 않으면 잠시 후 다시 시도해주세요.',
    };
    const reservation = await this.db.transaction(async (m) => {
      await m.query(
        "DELETE FROM password_reset_requests WHERE requested_at<now()-interval '1 day'",
      );
      await m.query(
        "DELETE FROM password_resets WHERE expires_at<now()-interval '1 day'",
      );
      const granted = await m.query(
        "INSERT INTO password_reset_requests(email_hash) VALUES($1) ON CONFLICT(email_hash) DO UPDATE SET requested_at=now() WHERE password_reset_requests.requested_at<now()-interval '60 seconds' RETURNING email_hash",
        [tokenHash(email)],
      );
      if (!granted.length) return null;
      const [user] = await m.query(
        'SELECT id FROM users WHERE email=$1 FOR SHARE',
        [email],
      );
      if (!user) return null;
      const token = randomBytes(32).toString('base64url');
      const hash = tokenHash(token);
      await m.query('DELETE FROM password_resets WHERE user_id=$1', [user.id]);
      await m.query(
        'INSERT INTO password_resets(user_id,token_hash) VALUES($1,$2)',
        [user.id, hash],
      );
      return { token, hash };
    });
    if (reservation) {
      const send = new Promise<void>((resolve) => setImmediate(resolve))
        .then(async () => {
          try {
            await this.mailer.send(
              email,
              `${this.config.getOrThrow<string>('PASSWORD_RESET_URL')}#token=${reservation.token}`,
              `reset/${reservation.hash}`,
            );
          } catch {
            await this.db.query(
              'DELETE FROM password_resets WHERE token_hash=$1',
              [reservation.hash],
            );
          }
        })
        .catch(() => {
          /* No reset secrets or account existence are logged. */
        });
      this.pending.add(send);
      void send.finally(() => this.pending.delete(send));
    }
    return accepted;
  }
  async confirm(token: string, password: string) {
    this.enabled();
    const hash = await hashPassword(password);
    const fail = () =>
      new BadRequestException({
        code: 'RESET_TOKEN_INVALID',
        message: 'Reset link expired or was already used',
      });
    await this.db.transaction(async (m) => {
      const [lookup] = await m.query(
        'SELECT user_id FROM password_resets WHERE token_hash=$1',
        [tokenHash(token)],
      );
      if (!lookup) throw fail();
      const users = await m.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [lookup.user_id],
      );
      if (!users.length) throw fail();
      const rows = await m.query(
        'WITH changed AS (UPDATE password_resets SET consumed_at=now() WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now() RETURNING user_id) SELECT * FROM changed',
        [tokenHash(token)],
      );
      if (!rows.length) throw fail();
      await m.query(
        'UPDATE users SET password_hash=$2,password_enabled=true,updated_at=now() WHERE id=$1',
        [lookup.user_id, hash],
      );
      await m.query('DELETE FROM auth_sessions WHERE user_id=$1', [
        lookup.user_id,
      ]);
      await m.query(
        'UPDATE password_resets SET consumed_at=coalesce(consumed_at,now()) WHERE user_id=$1',
        [lookup.user_id],
      );
    });
  }
  async onModuleDestroy() {
    await Promise.allSettled(this.pending);
  }
}
