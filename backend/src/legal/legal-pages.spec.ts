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

  it('keeps production registration disabled until approved documents are configured', () => {
    const settings = authSettings({ NODE_ENV: 'production' });
    expect(settings.registrationEnabled).toBe(false);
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
      authSettings({ AUTH_POLICY_DOCUMENTS: policies('draft-2026-11-19') }),
    ).toThrow('approved legal page');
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
