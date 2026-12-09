# 로컬 통합 검증 (BE-21)

2026-11-13 최종 검증은 Node 24.22.3/npm 11.19.1에서 `npm ci`, typecheck/lint/build, 단위2, PostgreSQL migration 통합1(19개 up/down/up), health E2E1, AI 계약26, HTTP109(23 suites)가 모두 통과했습니다. 실제 컨트롤러/OpenAPI 경로는 [87개](api-inventory.json)이며 family/user 권한·중복·동시성·파일·생성 상태·커뮤니티 전 구간을 검사합니다. 로컬 CLI도 실제 19개 migration 적용과 seed 재실행 0건(기존 개발 예제4 보존)을 확인했습니다.

`community-e2e.api-test.mjs`는 실제 TCP에서 비공개 나들이→초안/미리보기→문안/사진 동의→게시/필터→도움→신고→숨김/복구→문안 수정/삭제→계정·파일 정리와 기본 공개 비활성화를 검증합니다. 운영자 fixture는 격리된 schema에서만 부여합니다. 동시에 늦은 AI 폴링 오류가 이미 완료된 작업을 partial로 되돌리는 회귀를 재현해 수정했습니다. 종결된 attempt의 늦은 상태 응답도 반영하지 않습니다.

`npm audit --omit=dev`는 0건입니다. 전체 감사에는 기존 개발/배포 도구 체인의 24건(low5/moderate17/high2)이 남았습니다. high는 @nestjs/mau 하위 tmp/undici이며 npm의 자동 제안은 @nestjs/mau의 다른 버전 계열로 변경합니다. 이번 범위에서 제외한 배포 도구 동작을 미검증 상태로 바꾸거나 `audit fix --force`하지 않았습니다. 현재 런타임 의존성과 이 개발 도구 위험을 구분하고 후속 도구 업데이트 때 별도 검증해야 합니다.

Node 24에서 로컬 PostgreSQL `_test` DB만 사용합니다. 실제 API 테스트는 독립 schema에 migration을 모두 적용하고 완료 후 자기 schema/`.data` 파일만 제거합니다. 운영·외부 DB는 안전 검사에서 거부합니다.

```powershell
$env:DATABASE_URL='postgresql://airang:local-test-only@127.0.0.1:55432/airang_test'
$env:TEST_DATABASE_URL=$env:DATABASE_URL
npm ci
npm run typecheck
npm run lint
npm run test
npm run test:integration
npm run test:e2e
npm run test:contract
npm run test:api
```

위 비밀번호는 폐기 가능한 로컬 테스트 전용 예제입니다. 실제 자격 정보를 문서/커밋에 넣지 않습니다. Docker 테스트 DB 생성은 database 문서를 따릅니다. Windows의 기본 Node22 대신 Node24를 PATH에 먼저 두어야 합니다.

`network-contract.api-test.mjs`는 실제 TCP에서 Nest API를 실행합니다. 운영 main과 같은 `configureApi`로 prefix, 엄격한 ValidationPipe, CORS, Swagger를 구성합니다. OpenAPI의 모든 method/path를 Nest 컨트롤러 메타데이터와 비교해 누락·가상 경로가 없는지 검증합니다. 2026-11-13 이 시점 70개 경로가 일치했습니다. 이후 기능이 추가되면 테스트가 현재 전체 경로를 다시 비교합니다.

가족→아이→한국어 조건 추천→62초 활동→주간 리포트 요청과 WAV multipart→동의한 목소리→캐스팅→음성 생성 대기/조회→철회→계정 정리를 실제 HTTP로 검증합니다. Nest/DB/HTTP adapter를 대체하지 않습니다. AI만 loopback 계약 fixture이며 테스트용 키로 인증하고 실제 WAV 바이트·idempotency header·만료 메타데이터·삭제 응답을 검사합니다. fixture의 `.invalid` 오디오 URL은 계약 검증용 참조이고 실제 음성 파일이 아닙니다. 파일 재생 성공으로 간주하지 않습니다.

Android의 `Models.kt`, `AirangRepository.kt`, `android/docs/play-record.md`를 읽기 전용으로 참고했습니다. 실제 Android의 Real repository 연결은 설정되지 않았고 기존 Mock의 `cups` 등 문자열 ID와 서버 UUID가 다릅니다. 클라이언트는 서버 추천 응답의 `items[].id`를 활동 요청 `contentId`로 전달해야 하며 생년월일에서 서버가 연령을 계산합니다. duration은 분으로 반올림하지 않고 `durationSeconds`, 반응은 `즐거워요/괜찮아요/아쉬워요`, memo는 최대 200자입니다. 운영 Android 코드는 수정하지 않았습니다.

실제 AI 제공자·실제 Android 앱과의 통합 E2E는 수행하지 못했습니다. Notion/Figma 원본 접근도 실패했습니다. 이슈 #28은 이 외부 검증 의존성을 남기고 종료하지 않습니다. 계약 fixture·Mock과 실제 서비스 검증을 구분합니다. CI/CD·배포 인프라는 이번 범위에서 만들지 않습니다.
