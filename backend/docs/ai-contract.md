# BE-04: Android·AI 계약 초안 및 Adapter

이 문서는 사용자 요청과 기존 코드에서 도출한 **제안 계약**입니다. Notion 5개 문서는 404, Figma는 권한 오류로 읽지 못했습니다. 외부 AI 담당자·Android 담당자와 합의한 명세가 아니며 실제 서비스 호환성을 검증하지 않았습니다. AI 모델은 구현하지 않습니다.

## 실행 및 경계

`AiAdapter`는 등록·등록 상태·삭제·동화 합성·작업 상태를 제공합니다. `AiModule`을 소비하는 인증된 기능 모듈은 `AI_ADAPTER` 토큰을 주입합니다. 아직 AppModule에 연결하거나 외부에 AI 호출 endpoint를 공개하지 않았습니다. BE-16/17이 가족 소속과 DB 작업 상태를 검증한 다음 호출해야 합니다. Adapter에 전달한 familyId는 권한 증명이 아닙니다.

`AI_ADAPTER=mock`을 명시하고 개발/테스트 환경에서만 Mock을 선택합니다. 운영에서는 Mock을 거부합니다. HTTP 모드는 `AI_BASE_URL`, `AI_API_KEY`, `AI_AUDIO_HOSTS`가 필요하며 설정 누락·실패를 Mock 성공으로 바꾸지 않습니다. HTTP는 HTTPS만 허용합니다. 테스트 생성자에서 명시적으로 허용한 loopback HTTP만 예외입니다. 요청 redirect를 따르지 않습니다.

Mock은 메모리에만 존재하는 시뮬레이터입니다. 반환하는 `https://mock.invalid/...`는 다운로드 가능한 오디오가 아닙니다. 재시작 시 상태가 사라집니다. 영속 작업·캐시·문장별 재시도·삭제 작업 기록은 BE-16/17에서 DB로 구현해야 합니다. 시뮬레이터를 실제 음성 생성으로 보고하지 않습니다.

## AI 서비스 HTTP v1 제안

공통 헤더: `Authorization: Bearer <service-key>`, `Content-Type: application/json`. 등록·합성 POST에 `Idempotency-Key`를 전송합니다. 동일 가족/작업 종류/키의 재시도는 같은 ID를 반환하고, 같은 키의 다른 payload는 409여야 합니다. 외부 서비스가 이 원칙을 구현해야 재시도도 안전합니다. Adapter는 최대 2회 재시도하며 설정상 0~3회로 제한합니다. 429·5xx·연결 실패·timeout만 재시도하며 25/50/100ms 지연을 적용합니다. 각 시도의 기본 제한은 응답 body까지 5초입니다.

| AI endpoint | 입력 | 응답 |
| --- | --- | --- |
| POST `voices` | `{familyId,sampleMediaId,idempotencyKey}` | `{voiceId,status}` |
| GET `voices/:voiceId` | opaque ID | `{voiceId,status}` |
| DELETE `voices/:voiceId` | opaque ID | `{voiceId,status:"deleted"}` |
| POST `story-jobs` | `{familyId,storyId,idempotencyKey,sentences:[{sentenceId,text,voiceId}]}` | `{jobId,status,sentences}` |
| GET `story-jobs/:jobId` | opaque ID | `{jobId,status,sentences}` |

음성 상태: `pending`, `ready`, `failed`, `deleted`. 작업 상태: `queued`, `running`, `partial`, `completed`, `failed`. 문장 상태: `pending`, `completed`(+audioUrl), `failed`(+errorCode). 완료 작업은 모든 문장이 완료여야 하며 실패 작업은 모두 실패여야 합니다. queued는 모든 문장이 pending이어야 합니다. 실패·대기 문장은 오디오를 반환할 수 없습니다. 완료 오디오는 HTTPS·허용 hostname·443만 허용하며 사용자정보가 포함된 URL은 거부합니다. 응답의 임의 추가 필드는 반환 DTO에서 제거합니다.

샘플 mediaId를 외부 서비스가 읽을 수 있는 방식과 오디오 signed URL 만료 정책은 아직 합의하지 않았습니다. 원본 비공개 파일을 공개 URL로 바꾸어 우회하지 않습니다. 현재 계약에는 callback을 포함하지 않으며 서버가 polling합니다.

오류 매핑: 401/403 → `AUTH_FAILED`, 404 → `NOT_FOUND`, 409 → `CONFLICT`, 429/5xx/연결 실패 → `UNAVAILABLE`, timeout → `TIMEOUT`, 잘못된 JSON·형태·ID·오디오 URL·1MiB 초과 응답 → `INVALID_RESPONSE`. 외부 오류 본문과 인증키는 오류 메시지나 로그에 포함하지 않습니다. payload는 문장 1~500개, 문장당 2,000자, 합계 100,000자로 제한합니다. opaque ID·멱등 키는 ASCII 영숫자·밑줄·하이픈 1~128자입니다.

## Android REST 계약 제안

API prefix는 `/api/v1`입니다. 현재 실제 구현은 GET `/health`뿐입니다. 다음은 후속 이슈의 **미구현 계약 초안**이며 Swagger에서 제공되는 실제 API와 구분합니다.

| 영역 | 예정 endpoint | 서버 검증 |
| --- | --- | --- |
| 인증 (BE-05) | POST `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`; GET `/users/me` | 토큰 만료·회전·폐기, userId/role 입력 거부 |
| 가족 (BE-06) | POST `/families`, `/families/:id/invites`, `/invites/accept`; GET `/families/:id` | 서버의 membership·owner 권한 |
| 기록 (BE-12) | CRUD `/families/:id/activities` | 가족 소속, 아이·미디어 소속, 작성자, 중복 키 |
| 동화 (BE-15~18) | `/stories/:id`, `/families/:id/voices`, `/families/:id/stories/:storyId/jobs`, `/story-jobs/:id` | 가족 소속 및 작업·음성·캐스팅 소유권 |
| 커뮤니티 (BE-22~28) | `/activities/:id/review-preview`, `/reviews`, `/reviews/:id/helpful`, `/reviews/:id/reports` | 명시적 공개 동의, 비공개 원본 분리, 작성자·관리자 검증 |

제안 응답은 직접 JSON resource이며 목록은 `{items,nextCursor}`입니다. pagination 기본 20/최대 100, 서버가 opaque cursor를 검증합니다. 인증 Bearer와 UUID path를 사용합니다. 오류 초안은 `{statusCode,code,message}`이며 validation detail에는 비밀번호·토큰·샘플 데이터를 포함하지 않습니다. POST mutation의 `Idempotency-Key`는 사용자/가족/작업에 묶고 다른 payload 재사용은 409로 처리합니다. 이 공통 응답 및 cursor 규칙은 후속 구현에서 실제 DTO·Swagger와 함께 확정해야 합니다.

## 검증

`npm run test:contract`는 먼저 TypeScript를 빌드하고 Jest ESM으로 실제 컴파일된 Adapter를 호출합니다. 23개 테스트가 통과했습니다. Mock 성공·대기·일부 문장 실패·전체 실패·삭제 실패·timeout·중복 키·생성 중 재요청과 잘못된 입력을 검증합니다. HTTP 테스트는 실제 loopback HTTP 서버를 실행해 인증 헤더, 멱등 키 유지, 5xx/429 재시도, 인증 실패, 잘못된 응답, timeout, body 제한, redirect 거부, 문장별 오디오 URL 정책을 검증합니다. 이는 **로컬 계약 fixture**와의 통합이며 실제 외부 AI/Android E2E가 아닙니다.

기존 Vitest health 테스트를 유지합니다. 이번 로컬 환경은 Node 22.17/npm 11.6이며 README 권장 Node 24.15+ 환경은 아직 검증하지 않았습니다. Jest ESM 실행은 Node의 experimental VM modules 플래그를 사용합니다.
