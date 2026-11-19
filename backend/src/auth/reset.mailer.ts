import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
export const RESET_MAILER = Symbol('RESET_MAILER');
export interface ResetMailer {
  send(to: string, link: string, key: string): Promise<void>;
}
@Injectable()
export class ResendResetMailer implements ResetMailer {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}
  async send(to: string, link: string, key: string) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${this.config.getOrThrow<string>('RESEND_API_KEY')}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify({
        from: this.config.getOrThrow<string>('MAIL_FROM'),
        to: [to],
        subject: 'AIRANG 비밀번호 재설정',
        text: `비밀번호 재설정을 요청하셨다면 15분 안에 아래 링크를 열어주세요. 요청하지 않았다면 이 메일을 무시해주세요.\n\n${link}\n\n링크는 한 번만 사용할 수 있으며 새 비밀번호 저장 후 기존 로그인은 모두 해제됩니다.`,
      }),
    });
    if (!r.ok) {
      await r.body?.cancel();
      throw new Error('Password reset delivery failed');
    }
    await r.body?.cancel();
  }
}
