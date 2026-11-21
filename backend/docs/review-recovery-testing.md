# 후기 이어쓰기와 두 계정 연동 검증 (#196)

2026-11-21. 백엔드 변경 범위는 활동별 작성자 후기 조회이며 Android는 이 API에 연결해야 합니다. 같은 사용자의 별도 로그인 세션을 다른 기기로 간주한 HTTP 회귀와 실제 모바일 기기 검증을 구분합니다.

## 확인한 외부 서버 설정

- 팀 배포 서버: `https://airang-backend-7m7p.onrender.com/api/v1`.
- Render의 AIRANG 프로젝트에는 `Production` 환경의 `airang-backend` 1개 서비스가 있습니다. 별도 외부 스테이징은 현재 구성되어 있지 않습니다.
- `/auth/options`: `registrationEnabled:true`, `googleEnabled:true`, `passwordResetEnabled:true`, `policies:[]`. 이번 시연은 수업용 무약관 가입이며 이메일 비밀번호는 8~128자입니다.
- 배포 Swagger의 런타임 설정은 `AI_ADAPTER=http`, **공개 후기 공유 비활성화**입니다. 이번 작업에서 운영 공개 공유를 켜지 않습니다.
- 가족 초대 사용 상태, 가족 찜 변경, 개인 찜 분리, 비공개 후기 초안 조회·수정은 이 서버에서 확인할 수 있습니다. 공개 후기 게시·열람·도움 반응은 503 `PUBLIC_SHARING_DISABLED`이므로 운영 서버에서 끝까지 테스트할 수 없습니다.
- 공개 기능 회귀는 `publicSharing:true`를 명시한 로컬 격리 PostgreSQL/API 테스트에서 수행합니다. 이 자동 테스트는 프론트가 접속할 수 있는 상시 외부 스테이징 URL을 제공하지 않습니다.

## 두 계정 준비와 프론트 확인 순서

실제 개인정보 대신 팀이 보관할 테스트용 계정 A(가족 관리자), B(일반 구성원)를 사용합니다. 이번 배포 검증에서 생성한 합성 계정은 검증 후 삭제하므로 공용 비밀번호나 영구 로그인 토큰을 제공하지 않습니다.

1. A로 가족·아이를 만들고 `POST /families/:familyId/invites`로 B의 `member` 초대를 발급합니다. B가 `/invites/accept`로 수락한 뒤 A의 다른 기기 또는 재로그인 세션에서 관리자용 초대 목록/단건 GET의 `state:used`와 `usedAt`을 확인합니다. B에게 관리자용 초대 조회를 허용하지 않습니다.
2. A의 가족 찜 PUT 후 B의 가족 찜 단건 GET이 `favorite:true`인지 확인합니다. B가 DELETE하면 A의 재조회는 false입니다. B의 개인 찜은 가족 찜과 별도입니다.
3. A가 작성한 outing 활동에 후기 초안을 만들고, A의 다른 세션에서 활동별 `/review` GET으로 같은 ID·문안·사진·version을 복구하여 기존 PATCH로 수정합니다. B와 다른 가족 계정은 A의 초안을 404로 받아야 합니다.
4. 공개 공유 활성화가 승인된 **별도 테스트 서버**에서는 가족별 `/review-policy`의 `enabled:true`를 확인합니다. A가 명시적으로 게시한 후기에서 B가 도움 표시를 누른 뒤 로그아웃·로그인하면 `{helpful:true,helpfulCount:1}`이어야 합니다. 취소 뒤 B의 다른 세션에서도 false와 0인지 확인합니다. 작성자는 본인 후기에 도움 표시를 할 수 없습니다.

## 자동 회귀 실행

Node 24, loopback의 `_test` PostgreSQL만 사용합니다. 운영 `.env.deploy`/`.env.render`를 테스트에 로드하지 않습니다.

```powershell
$env:TEST_DATABASE_URL='postgresql://airang:local-test-only@127.0.0.1:55432/airang_test'
npm.cmd run test:api -- --runTestsByPath test/review-recovery.api-test.mjs test/two-account-sync.api-test.mjs test/review-sharing.api-test.mjs test/review-interactions.api-test.mjs test/openapi.api-test.mjs
```

- `review-recovery`: 공개 비활성 환경, 응답 유실에 해당하는 서버 저장 후 ID 없는 새 세션 복구, 변경 재시도 충돌, 문안·사진 순서 복원, 동시 version 충돌, 작성자·가족 격리, 삭제·철회·숨김·원본 삭제·탈퇴 접근 차단.
- `two-account-sync`: 공개 활성 격리 환경, 관리자와 일반 구성원의 별도 세션, 수락 후 used, 가족 찜 동기화·개인 찜 분리, 게시된 후기의 원본 활동 조회, 로그아웃·재로그인 후 도움 반응 복원·취소.

실제 Android 두 기기 UI와 실제 Google 로그인 팝업은 별도 앱 연동 검증 대상입니다. 최종 테스트 수와 실제 배포 검증 결과는 연결된 PR에 기록합니다.
