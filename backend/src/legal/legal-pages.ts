import type { INestApplication } from '@nestjs/common';
import type { Response } from 'express';

// Drafts are deliberately not effective policies. Review and change both values together.
export const legalDocuments = {
  terms: { version: 'draft-2026-11-22', effectiveDate: '확정 전' },
  privacy: { version: 'draft-2026-11-22', effectiveDate: '확정 전' },
} as const;

const style = `:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f5f8f4;color:#223329;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Noto Sans KR",sans-serif;line-height:1.75}header,main,footer{max-width:760px;margin:auto;padding:0 20px}header{padding-top:28px}header a{color:#285f47;text-decoration:none;font-weight:700}main{padding-top:24px;padding-bottom:60px}article{background:#fff;border:1px solid #dce7df;border-radius:18px;padding:clamp(22px,5vw,48px);box-shadow:0 6px 24px #163a2210}h1{font-size:clamp(1.8rem,5vw,2.5rem);line-height:1.3;margin:0 0 12px}h2{font-size:1.18rem;margin:38px 0 8px}p,li{overflow-wrap:anywhere}ul{padding-left:1.35em}.meta{color:#52695b;font-size:.92rem}.draft{background:#fff5df;border-left:4px solid #b77718;padding:14px 16px;border-radius:6px;margin:24px 0}.todo{background:#f0f4f1;padding:14px 16px;border-radius:8px}nav{display:flex;gap:18px;flex-wrap:wrap;margin:20px 0}nav a{color:#285f47;text-underline-offset:4px}footer{padding-bottom:40px;color:#52695b;font-size:.9rem}@media(max-width:560px){header{padding-top:20px}main{padding-top:14px}article{border-radius:12px}h2{margin-top:30px}}`;

const terms = `<h2>운영 주체와 서비스</h2><p>AIRANG 개발팀은 가족 나들이 장소 조회, 아이 프로필·활동 기록, 가족 공유 기능을 운영합니다. AI 음성과 공개 후기는 운영 설정에 따라 켜거나 끕니다. 현재 배포에서는 AI 음성이 켜져 있고 공개 후기는 꺼져 있습니다.</p><h2>계정과 가족 공간</h2><p>이메일 계정으로 가입할 수 있고 Google 로그인은 별도 설정 후 이용할 수 있습니다. 가족 초대는 내용을 미리 확인하고 참여를 선택하면 처리됩니다. 가족 구성원만 가족 공간에 접근하며 소유자 권한이 필요한 작업이 있습니다. 가족에 입력한 공동 자료는 다른 구성원도 이용할 수 있습니다.</p><h2>기록과 탈퇴</h2><p>사용자는 본인이 작성한 활동과 일부 콘텐츠를 삭제할 수 있습니다. 아이 프로필 삭제는 현재 목록에서 숨기는 방식이며 연결된 모든 기록의 즉시 물리 삭제를 뜻하지 않습니다. 탈퇴 시 본인 계정과 개인 자료의 정리가 시작되고, 다른 가족 구성원의 공동 자료는 계속 남을 수 있습니다. 다른 구성원이 있는 가족의 마지막 소유자는 소유권을 이전한 뒤 탈퇴할 수 있습니다.</p><h2>문의 및 미확정 사항</h2><p>운영 주체: AIRANG 개발팀 · 문의: [운영자 이메일]</p><p class="todo">TODO: 이용 자격·금지 행위·게시물 권리·서비스 중단·책임 및 분쟁 절차는 운영·법률 검토 후 확정합니다.</p>`;
const privacy = `<h2>운영 주체와 문의</h2><p>개인정보 처리 주체: AIRANG 개발팀 · 개인정보 문의처: [운영자 이메일]</p><p class="todo">TODO: 실제 운영자 이메일과 권리 행사·고충 처리 담당자를 확정합니다.</p><h2>처리 항목과 목적</h2><ul><li>계정·인증: 이메일, 표시 이름, 비밀번호 해시, 설정 시 Google 계정 고유 식별자·검증된 이메일·이름, 세션과 재설정 요청 기록을 로그인·보안에 사용합니다.</li><li>가족 기능: 가족명·구성·역할·초대, 보호자 호칭·동네, 아이 별명·생년월일, 준비물·활동·찜 기록을 가족 공간과 추천 기능에 사용합니다.</li><li>선택 기능: 업로드 사진·음성·녹음, 이야기·읽기 기록을 해당 기능에 사용합니다. 가족 목소리 동화를 쓰려고 등록한 목소리 녹음(60~120초)은 음성 합성을 위해 외부 업체로 전송됩니다. 아래 "외부 처리 흐름"의 AI 음성 항목을 확인하세요. 공개 후기를 활성화하고 사용자가 별도 게시를 선택한 경우 제목·본문·구/동 단위 지역·연령대·이미지 등이 공개될 수 있습니다. 현재 배포의 공개 후기 기능은 비활성입니다.</li><li>동의 기록: 문서 종류·버전·동의 여부·문서 URL·기록 시각을 동의 이력 확인에 사용합니다.</li></ul><h2>아동 정보와 위치</h2><p>아동은 직접 가입하지 않고 계정 소유 가족 구성원이 아이 별명과 생년월일을 등록합니다. 가족 구성원은 해당 가족의 아이 프로필과 공동 기록을 볼 수 있습니다. 가입자의 법정대리인 여부를 확인하는 별도 절차는 현재 구현되어 있지 않습니다. 만 14세 미만 아동 정보 처리에 필요한 법정대리인 동의·확인 요건은 운영 전 검토해야 합니다.</p><p>보호자 프로필과 나들이 기록에는 입력한 동네를 저장할 수 있습니다. 장소 데이터에는 장소 좌표가 있을 수 있지만 사용자의 GPS 좌표·이동 경로·기준역 이동시간을 수집·저장하는 기능은 현재 확인되지 않았습니다. 사용자가 나들이 기록에 입력한 지역과 공개 후기에서 선택한 지역은 서로 다른 데이터입니다.</p><h2>보유와 파기</h2><p>회원 탈퇴 또는 처리 목적 달성으로 불필요해진 개인정보는 파기를 원칙으로 합니다. 탈퇴 시 계정·세션·개인 찜·본인 작성 활동 및 가족 관계가 DB에서 삭제되고, 단독 가족이면 가족 자료도 정리 대상이 됩니다. 다른 구성원이 남은 가족의 아이 프로필·공동 찜·다른 사람의 기록은 유지될 수 있습니다. 아이 프로필의 개별 삭제는 먼저 숨김 처리됩니다. 업로드 파일·외부 음성은 별도 삭제 작업이 완료되어야 실제 파기가 확인되며 실패 시 재시도 대상이 남습니다. 탈퇴 처리 상태 영수증은 최대 30일 조회할 수 있습니다.</p><p class="todo">TODO: 백업 30일·보안/접속 로그 90일은 목표 정책으로 검토 중이며 현재 운영 환경의 자동 파기를 검증하지 못했습니다. 항목별 실제 보유기간, 백업·로그 파기 절차와 법령상 별도 보존 의무의 근거·기간을 확정합니다.</p><h2>외부 처리 흐름</h2><ul><li>Google OAuth: 현재 배포에서 켜져 있습니다. Android의 Google 로그인 후 ID 토큰을 서버가 검증하고 식별자·이메일·이름을 계정 연결에 사용합니다. Google에 가족·아동 기록을 전송하는 코드는 확인되지 않았습니다.</li><li>Render: NestJS 서버 실행과 요청 처리. 서버를 통과하는 계정·가족 데이터와 접속 기록의 실제 처리 범위·리전을 확인해야 합니다.</li><li>Supabase: 운영 구성에서 PostgreSQL DB와 비공개 파일 저장소로 계정·가족·콘텐츠 메타데이터 및 업로드 파일을 저장합니다.</li><li>Resend: 현재 배포에서 켜져 있습니다. 비밀번호 재설정 메일 발송에 이메일 주소와 일회용 재설정 링크를 전달합니다.</li><li>AI 음성(AIRANG AI 서비스와 ElevenLabs): 현재 배포에서 켜져 있습니다. 사용자가 목소리 등록에 동의하고 올린 녹음(60~120초 WAV)은 AIRANG 서버의 비공개 저장소에 보관되고, AIRANG AI 서비스를 거쳐 ElevenLabs(미국)로 전송되어 목소리 복제에 쓰입니다. AIRANG AI 서비스는 녹음 원본을 저장하지 않습니다. 복제된 목소리는 사용자가 앱에서 목소리를 삭제하거나 탈퇴할 때까지 ElevenLabs 계정에 남습니다. 동화를 가족 목소리로 만들 때는 동화 문장의 글도 ElevenLabs로 전송됩니다. 만들어진 오디오는 AIRANG AI 서비스의 디스크에 보관되며 목소리를 삭제하거나 서버가 다시 시작되면 지워집니다. 목소리를 삭제하면 ElevenLabs의 복제 목소리와 AIRANG 서버의 녹음 원본이 함께 삭제 대상이 되고, 삭제가 실패하면 서버가 다시 시도합니다. AIRANG 서버가 AI 서비스로 보내는 것은 녹음, 동화 문장, 내부 식별자이며 아이의 이름·생년월일·활동 기록은 보내지 않습니다.</li></ul><p class="todo">TODO: ElevenLabs가 전송받은 녹음과 문장을 자체적으로 얼마나 보관하는지는 확인하지 못했습니다. 계정 소유자는 2026-11-22에 계정의 모델 학습용 데이터 사용 설정이 꺼져 있음을 확인했으나, 이는 계정 설정에 대한 보고이며 약관·계약으로 검증한 내용이 아닙니다. 목소리 녹음은 국외(미국)로 전송되므로 국외 이전의 항목·근거·동의 방법을 운영 전 확정해야 합니다.</p><p class="todo">TODO: 실제 수탁자 법인명·계약 관계, 서버/DB/파일 리전, 그 밖의 국외 이전 국가·항목·근거·방법, 각 서비스의 보관 기간을 운영 콘솔과 계약으로 확인해 공개합니다.</p><h2>권리 행사</h2><p>앱에서 프로필 수정, 아이 프로필·활동 삭제, 계정 탈퇴를 요청할 수 있습니다. 계정 탈퇴 뒤 삭제 작업 상태는 발급된 영수증으로 확인할 수 있습니다.</p><p class="todo">TODO: 그 밖의 열람·정정·처리정지·삭제 요청 접수 및 법정대리인 권리 행사 절차를 확정합니다.</p>`;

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
