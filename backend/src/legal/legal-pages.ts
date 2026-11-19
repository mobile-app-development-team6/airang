import type { INestApplication } from '@nestjs/common';
import type { Response } from 'express';

// Drafts are deliberately not effective policies. Review and change both values together.
export const legalDocuments = {
  terms: { version: 'draft-2026-11-19', effectiveDate: '확정 전' },
  privacy: { version: 'draft-2026-11-19', effectiveDate: '확정 전' },
} as const;

const style = `:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f5f8f4;color:#223329;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Noto Sans KR",sans-serif;line-height:1.75}header,main,footer{max-width:760px;margin:auto;padding:0 20px}header{padding-top:28px}header a{color:#285f47;text-decoration:none;font-weight:700}main{padding-top:24px;padding-bottom:60px}article{background:#fff;border:1px solid #dce7df;border-radius:18px;padding:clamp(22px,5vw,48px);box-shadow:0 6px 24px #163a2210}h1{font-size:clamp(1.8rem,5vw,2.5rem);line-height:1.3;margin:0 0 12px}h2{font-size:1.18rem;margin:38px 0 8px}p,li{overflow-wrap:anywhere}ul{padding-left:1.35em}.meta{color:#52695b;font-size:.92rem}.draft{background:#fff5df;border-left:4px solid #b77718;padding:14px 16px;border-radius:6px;margin:24px 0}.todo{background:#f0f4f1;padding:14px 16px;border-radius:8px}nav{display:flex;gap:18px;flex-wrap:wrap;margin:20px 0}nav a{color:#285f47;text-underline-offset:4px}footer{padding-bottom:40px;color:#52695b;font-size:.9rem}@media(max-width:560px){header{padding-top:20px}main{padding-top:14px}article{border-radius:12px}h2{margin-top:30px}}`;

const terms = `<h2>서비스 개요</h2><p>AIRANG은 가족의 나들이 장소 조회, 아이 관련 기록, 가족 공유 기능을 제공하는 서비스입니다. 일부 AI 음성·공개 후기 기능은 운영 설정에 따라 사용할 수 없습니다.</p><h2>계정과 가족 공간</h2><p>사용자는 이메일 또는 설정된 Google 로그인으로 계정을 만들 수 있습니다. 가족 초대는 유효한 초대 코드를 확인하고 참여를 선택한 뒤 처리됩니다. 가족 구성원 권한에 따라 이용할 수 있는 기능이 달라집니다.</p><h2>콘텐츠와 탈퇴</h2><p>가족 공간에 기록하거나 업로드한 내용은 구성원에게 공유될 수 있습니다. 계정 탈퇴 기능은 재인증 후 처리되며, 가족의 유일한 소유자인 경우 소유권 이전이 먼저 필요할 수 있습니다.</p><h2>운영 정책 확정 필요</h2><p class="todo">TODO: 이용 자격, 금지 행위, 게시물 권리·신고 처리, 서비스 변경·중단, 책임 범위, 분쟁 처리 절차와 사업자 연락처를 운영·법률 검토 후 확정해야 합니다.</p>`;
const privacy = `<h2>코드에서 확인된 처리 항목</h2><ul><li>계정: 이메일, 표시 이름, 비밀번호 해시 또는 Google 계정 식별자, 로그인 세션.</li><li>가족 기능: 가족 구성·초대·역할, 보호자 호칭과 동네, 아이 별명·생년월일, 준비물·활동 기록.</li><li>선택 기능 이용 시: 사진·음성·녹음 파일, 생성된 이야기 및 읽기 기록, 공개 후기·이미지·신고 기록.</li><li>동의 기록: 문서 종류, 버전, 동의 여부, 문서 URL, 서버 기록 시각.</li></ul><h2>코드에서 확인된 이용 목적</h2><p>계정 인증과 보안, 가족 공간 운영, 장소·활동·이야기 기능 제공, 사용자가 선택한 미디어 처리와 공개 후기 관리에 사용됩니다. 실제로 활성화한 외부 AI·저장소·메일 서비스의 처리 범위는 별도 확인이 필요합니다.</p><h2>보관과 삭제</h2><p>계정 탈퇴 요청 시 관련 계정 정보와 가족 자료의 삭제 절차가 시작됩니다. 업로드 파일과 공개 이미지의 삭제는 별도 작업으로 처리될 수 있습니다. 재설정 토큰은 15분, Google 로그인 nonce는 5분 유효합니다. 이는 전체 개인정보 보유 기간을 의미하지 않습니다.</p><p class="todo">TODO: 항목별 정확한 보유 기간, 법정 보존 사유, 백업·로그 삭제 기간, 외부 처리업체·국외 이전, 정보주체 권리 행사 절차, 개인정보 보호책임자 및 연락처를 운영·법률 검토 후 확정해야 합니다.</p>`;

export function legalHtml(kind: 'terms' | 'privacy') {
  const title = kind === 'terms' ? '이용약관' : '개인정보처리방침';
  const document = legalDocuments[kind];
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | AIRANG</title><style>${style}</style></head><body><header><a href="/legal/terms">AIRANG</a><nav aria-label="법적 문서"><a href="/legal/terms">이용약관</a><a href="/legal/privacy">개인정보처리방침</a></nav></header><main><article><h1>${title}</h1><p class="meta">문서 버전: ${document.version} · 시행일: ${document.effectiveDate}</p><p class="draft" role="status">검토용 초안입니다. 시행일과 운영 정책이 확정되지 않았으며 회원가입 동의 문서로 활성화하면 안 됩니다.</p>${kind === 'terms' ? terms : privacy}</article></main><footer>© AIRANG · 문서 내용 확정 전</footer></body></html>`;
}

export function registerLegalPages(app: INestApplication) {
  for (const kind of ['terms', 'privacy'] as const) {
    app
      .getHttpAdapter()
      .get(`/legal/${kind}`, (_request: unknown, res: Response) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        );
        res.send(legalHtml(kind));
      });
  }
}
