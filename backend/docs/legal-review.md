# AIRANG 법적 문서 검토 기록 (PR #126)

두 웹 문서는 현재 `draft-2026-11-22`이며 시행일은 확정 전입니다. `v1.0.0`은 후보일 뿐입니다. 수업 프로젝트에서는 `AUTH_POLICY_DOCUMENTS`를 설정하지 않고 신규 가입을 허용합니다. 초안을 정식 동의 문서로 제시하거나 동의 기록을 생성하지 않습니다.

## 코드·배포 구성에서 확인한 사실

| 항목 | 현재 동작 |
| --- | --- |
| 계정 탈퇴 | 재인증 후 사용자·세션·개인 찜·본인 활동·가족 관계를 DB에서 삭제. 마지막 가족 소유자는 이전 필요. 단독 가족의 자료와 본인/가족 미디어는 후속 정리 대상. 타 구성원의 기록은 보존. `accounts.service.ts`, `account-deletion.md` |
| 아동 프로필 삭제 | `children.deleted_at` 설정으로 목록에서 제외. 즉시 물리 삭제를 보장하지 않음. 가족 구성원 권한으로 조회·변경. `children.service.ts`, `family.service.ts` |
| 가족 장소 찜 | `family_place_favorites`에 가족 단위 저장. 작성자 탈퇴 시 `created_by`만 NULL, 가족 레코드는 유지. 가족 삭제 시 cascade. 개인 찜과 별개. |
| 위치 | 보호자 동네와 나들이 활동 동네는 저장. 장소 좌표는 장소 데이터. 사용자 GPS·경로·기준역 이동시간 저장 기능은 확인되지 않음. |
| 공개 후기 | `PUBLIC_SHARING_ENABLED=false`인 배포 구성. 활성화 시 별도 게시 동의와 구/동, 연령대, 작성자 별칭·이미지 공개 가능. 가족 내부 활동과 구분. |
| 외부 처리 | Render에서 서버 운영, Supabase DB·Storage 사용. 2026-11-22 배포 서버의 `GET /auth/options`는 `googleEnabled: true`, `passwordResetEnabled: true`이고 `render.yaml`은 `AI_ADAPTER=http`입니다. Google 로그인, Resend 메일, AI 음성이 모두 켜져 있습니다. |
| AI 음성 | 목소리 등록 녹음(60~120초 WAV)은 Supabase Storage에 보관되고 AIRANG AI 서비스를 거쳐 ElevenLabs(미국)로 전송됩니다. AI 서비스는 원본을 저장하지 않습니다. 복제된 목소리는 삭제·탈퇴 전까지 ElevenLabs 계정에 남고, 동화 문장의 글도 합성을 위해 전송됩니다. 생성 오디오는 AI 서비스 디스크에 있다가 목소리 삭제나 서버 재시작 때 지워집니다. 목소리를 삭제하면 서버의 녹음 원본도 함께 지웁니다(`voices.service.ts`). 서버가 AI 서비스로 보내는 것은 녹음·문장·내부 식별자뿐입니다(`ai.contract.ts`). ElevenLabs 자체의 보관 기간은 확인하지 못했습니다. 계정 소유자가 2026-11-22에 계정의 모델 학습용 데이터 사용 설정이 꺼져 있다고 확인했으나 약관·계약으로 검증한 것은 아닙니다. |

현재 코드·설정으로 백업 30일과 보안·접속 로그 90일 삭제를 보장할 수 없습니다. 로그/백업 운영 정책과 자동 삭제를 검증하기 전까지 목표 정책으로만 남깁니다. 법정 보존 의무도 AIRANG의 실제 거래·서비스 운영 항목에 맞춰 근거와 기간을 확정해야 하며 임의 기간을 기재하지 않습니다.

만 14세 미만 아동이 직접 가입하는 경로는 없지만, 보호자가 아동 프로필을 만드는 기능에 법정대리인 신분을 확인하는 별도 절차도 없습니다. 실제 운영·법률 검토가 필요합니다.

참고: [개인정보보호위원회 개인정보 처리방침 작성지침(2025.4.)](https://pipc.go.kr/np/cop/bbs/selectBoardArticle.do?bbsId=BS217&mCode=I030010000&nttId=11134), [개인정보 보호법 제21조(파기)](https://www.law.go.kr/lsBdyPrint.do?chrClsCd=010202&efYd=20260911&joNo=0021%3A00&lsiSeq=283839), [제22조의2(아동)](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1020398521), [제26조(위탁)](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1034516495), [제28조의8(국외 이전)](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029334953).

## 운영 확정 후 후속 작업

1. `[운영자 이메일]`, 법적 운영 주체·권리 행사 연락처를 확정한다.
2. Render·Supabase·Google·Resend·ElevenLabs의 실제 계약 주체, 처리 항목, 리전, 국외 이전 관계를 운영 콘솔과 계약으로 확인한다. Google·Resend·AI 음성이 지금 켜져 있으므로 공개 전에 반드시 끝낸다. 목소리 녹음의 국외(미국) 이전은 앱의 등록 동의 문구와 이 문서가 같은 내용을 말해야 한다.
3. 백업·로그·데이터별 보유 및 파기 기간과 필요한 법정 보존 근거를 정하고 실제 삭제 작업을 검증한다.
4. 아동 정보 등록 주체와 법정대리인 동의·확인 절차를 결정한다.
5. 문서 TODO를 해결하고 실제 공개일을 시행일로 정한다. `v1.0.0` 채택 시 코드의 두 문서 버전과 배포 페이지를 먼저 갱신한 후 `AUTH_POLICY_DOCUMENTS`를 같은 버전·URL로 설정한다. 변경된 문서의 과거 버전을 조회 가능하게 보관한다.
