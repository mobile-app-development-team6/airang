import { describe, expect, it } from 'vitest';
import { authSettings } from '../auth/auth.settings.js';
import { legalDocuments, legalHtml } from './legal-pages.js';

describe('legal pages', () => {
  it.each(['terms', 'privacy'] as const)(
    '%s exposes its draft version and pending effective date',
    (kind) => {
      const html = legalHtml(kind);
      expect(html).toContain(`문서 버전: ${legalDocuments[kind].version}`);
      expect(html).toContain('시행일: 확정 전');
      expect(html).toContain('회원가입 동의 문서로 활성화하면 안 됩니다');
      expect(html).toContain('<meta name="viewport"');
      expect(html).toContain(`href="/legal/${kind}"`);
    },
  );

  it('allows class-project registration without published documents', () => {
    const settings = authSettings({ NODE_ENV: 'production' });
    expect(settings.registrationEnabled).toBe(true);
    expect(settings.policies).toEqual([]);
  });
  it('rejects configuration pointing to a mismatched or draft hosted page', () => {
    const policies = (version: string) =>
      JSON.stringify(
        ['terms', 'privacy'].map((id) => ({
          id,
          title: id,
          version,
          url: `https://airang-backend-7m7p.onrender.com/legal/${id}`,
          required: true,
        })),
      );
    expect(() =>
      authSettings({ AUTH_POLICY_DOCUMENTS: policies('v1') }),
    ).toThrow('approved legal page');
    expect(() =>
      authSettings({
        AUTH_POLICY_DOCUMENTS: policies(legalDocuments.privacy.version),
      }),
    ).toThrow('approved legal page');
  });
  it('says where a registered voice goes and does not call the deployed integrations disabled', () => {
    const privacy = legalHtml('privacy');
    expect(privacy).toContain('ElevenLabs(미국)');
    expect(privacy).toContain(
      'AIRANG AI 서비스는 녹음 원본을 저장하지 않습니다',
    );
    expect(privacy).toContain(
      '목소리를 삭제하거나 탈퇴할 때까지 ElevenLabs 계정에 남습니다',
    );
    expect(privacy).toContain('동화 문장의 글도 ElevenLabs로 전송됩니다');
    // What was not verified stays an open item instead of a promise.
    expect(privacy).toContain(
      'ElevenLabs가 전송받은 녹음과 문장을 자체적으로 얼마나 보관하는지는 확인하지 못했습니다',
    );
    expect(privacy).toContain('약관·계약으로 검증한 내용이 아닙니다');
    expect(privacy).not.toContain('현재 배포에서는 비활성');
    expect(privacy).not.toContain('현재 배포 설정에는 활성 값이 없습니다');
    expect(privacy).not.toMatch(/학습에 (사용|이용)되지 않/);
    expect(legalHtml('terms')).toContain(
      '현재 배포에서는 AI 음성이 켜져 있고 공개 후기는 꺼져 있습니다',
    );
  });
  it('does not promise physical child deletion or unverified backup and log retention', () => {
    expect(legalHtml('terms')).toContain('숨기는 방식');
    const privacy = legalHtml('privacy');
    expect(privacy).toContain('[운영자 이메일]');
    expect(privacy).toContain('백업 30일·보안/접속 로그 90일은 목표 정책');
    expect(privacy).toContain(
      '법정대리인 여부를 확인하는 별도 절차는 현재 구현되어 있지 않습니다',
    );
    expect(privacy).toContain('공동 찜');
  });
});
