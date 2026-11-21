# BE-04: Android·AI 계약 초안 및 Adapter

이 문서는 사용자 요청과 기존 코드에서 도출한 **제안 계약**입니다. Notion 5개 문서는 404, Figma는 권한 오류로 읽지 못했습니다. 외부 AI 담당자·Android 담당자와 합의한 명세가 아니며 실제 서비스 호환성을 검증하지 않았습니다. AI 모델은 구현하지 않습니다.

## 실행 및 경계

`AiAdapter`는 등록·등록 상태·삭제·등록 취소·동화 합성·작업 상태를 제공합니다. 인증된 기능 모듈은 `AI_ADAPTER` 토큰을 주입합니다. BE-16의 VoicesModule이 AppModule에 연결되어 가족 소속·본인 샘플·동의·DB 상태를 검증한 다음 호출합니다. Adapter에 전달한 familyId는 권한 증명이 아닙니다.

AI_ADAPTER의 기본값은 disabled이며 AI 요청을 UNAVAILABLE로 거부하고 다른 API는 실행할 수 있습니다. `AI_ADAPTER=mock`을 명시하고 개발/테스트 환경에서만 Mock을 선택하며 운영에서는 거부합니다. HTTP 모드는 `AI_BASE_URL`, `AI_API_KEY`, `AI_AUDIO_HOSTS`가 필요하고 실패를 Mock 성공으로 바꾸지 않습니다. HTTPS가 기본이며 비운영에서 AI_ALLOW_LOCAL_HTTP=true를 명시한 loopback HTTP만 예외입니다. 요청 redirect를 따르지 않습니다.

Mock은 메모리에만 존재하는 시뮬레이터입니다. 반환하는 `https://mock.invalid/...`는 다운로드 가능한 오디오가 아닙니다. 재시작 시 상태가 사라집니다. 영속 작업·캐시·문장별 재시도·삭제 작업 기록은 BE-16/17에서 DB로 구현해야 합니다. 시뮬레이터를 실제 음성 생성으로 보고하지 않습니다.

## AI 서비스 HTTP v1 제안

공통 헤더: `Authorization: Bearer <service-key>`, `Content-Type: application/json`. 등록·합성 POST에 `Idempotency-Key`를 전송합니다. 동일 가족/작업 종류/키의 재시도는 같은 ID를 반환하고, 같은 키의 다른 payload는 409여야 합니다. 외부 서비스가 이 원칙을 구현해야 재시도도 안전합니다. Adapter는 429·5xx·연결 실패·timeout만 재시도합니다. 제한 시간과 재시도는 환경 변수로 정하며, 설정하지 않거나 비워 두면 이전에 코드에 고정돼 있던 값이 기본값입니다.

| 환경 변수 | 기본값 | 범위 | 뜻 |
| --- | --- | --- | --- |
| `AI_TIMEOUT_MS` | 5000 | 100~60000 | 한 번의 시도에서 응답 body까지 기다리는 시간 |
| `AI_REGISTER_TIMEOUT_MS` | 20000 | 100~60000 | 목소리 등록(`POST voices`)의 제한 시간. `AI_TIMEOUT_MS`보다 짧게 설정해도 그 값 이상으로 적용 |
| `AI_RETRIES` | 2 | 0~3 | 첫 시도 뒤의 재시도 횟수 |
| `AI_RETRY_BASE_MS` | 25 | 0~5000 | 재시도 전 대기. 시도마다 두 배(25/50/100ms) |

목소리 등록은 최대 12MiB의 녹음을 보내고 제공자의 복제를 기다리므로 다른 호출보다 오래 걸립니다. 5초에 묶여 있을 때는 긴 녹음의 등록이 `TIMEOUT`으로 실패할 수 있었습니다. 등록 요청은 응답까지 최악의 경우 `AI_REGISTER_TIMEOUT_MS × (AI_RETRIES + 1)` 동안 클라이언트를 기다리게 하므로, 값을 올릴 때는 앱의 읽기 제한(90초)과 `registering` 정리 기준(120초, [목소리 문서](voices.md))을 넘지 않게 합니다. AI 서비스가 잠에서 깨는 데 걸리는 시간이 제한보다 길면 첫 요청은 여전히 실패합니다.

| AI endpoint | 입력 | 응답 |
| --- | --- | --- |
| POST `voices` | `{familyId,sampleMediaId,idempotencyKey,sampleBase64,sampleContentType:"audio/wav"}` | `{voiceId,status}` |
| GET `voices/:voiceId` | opaque ID | `{voiceId,status}` |
| DELETE `voices/:voiceId` | opaque ID | `{voiceId,status:"deleted"}` |
| DELETE `voice-registrations/:requestKey` | `{familyId}` | `{requestId,status:"cancelled"}` |
| POST `story-jobs` | `{familyId,storyId,idempotencyKey,sentences:[{sentenceId,text,voiceId}]}` | `{jobId,status,sentences}` |
| GET `story-jobs/:jobId` | opaque ID | `{jobId,status,sentences}` |

음성 상태: `pending`, `ready`, `failed`, `deleted`. 작업 상태: `queued`, `running`, `partial`, `completed`, `failed`. 문장 상태: `pending`, `completed`(+audioUrl), `failed`(+errorCode). 완료 작업은 모든 문장이 완료여야 하며 실패 작업은 모두 실패여야 합니다. queued는 모든 문장이 pending이어야 합니다. 실패·대기 문장은 오디오를 반환할 수 없습니다. 완료 오디오는 HTTPS·허용 hostname·443만 허용하며 사용자정보가 포함된 URL은 거부합니다. 응답의 임의 추가 필드는 반환 DTO에서 제거합니다.

BE-16은 본인 private 샘플을 서버에서 읽어 정규화된 WAV Base64를 함께 전송합니다. 샘플을 공개 URL로 바꾸지 않습니다. 등록 응답을 잃어 external voiceId가 없을 때는 요청 키 취소를 사용하며, 제공자는 취소 후 늦은 등록도 막고 해당 요청의 산출물을 삭제해야 합니다. 이 보장은 실제 AI 팀과 아직 합의·검증하지 않았습니다. 오디오 signed URL 만료 정책도 미합의입니다. 현재 계약에는 callback을 포함하지 않으며 서버가 polling합니다.

오류 매핑: 401/403 → `AUTH_FAILED`, 404 → `NOT_FOUND`, 409 → `CONFLICT`, 429/5xx/연결 실패 → `UNAVAILABLE`, timeout → `TIMEOUT`, 잘못된 JSON·형태·ID·오디오 URL·1MiB 초과 응답 → `INVALID_RESPONSE`. 400·402·429 응답 본문의 `code` 가운데 `SAMPLE_TOO_SHORT`, `SAMPLE_NOT_SPEECH`, `QUOTA_EXCEEDED`만 그대로 전달하고 나머지 4xx는 `INVALID_REQUEST`입니다. `SAMPLE_NOT_SPEECH`는 AI 서비스가 실제 제공자를 쓸 때 말소리가 없는 녹음(무음, 일정한 소리)에 보내는 코드입니다. 외부 오류 본문과 인증키는 오류 메시지나 로그에 포함하지 않습니다. payload는 문장 1~500개, 문장당 2,000자, 합계 100,000자로 제한합니다. opaque ID·멱등 키는 ASCII 영숫자·밑줄·하이픈 1~128자입니다.

## Android REST 계약 제안

API prefix는 `/api/v1`입니다. 아래 표는 BE-04 당시의 영역별 계약 초안이며 현재 구현 상태·정확한 DTO는 각 기능 docs와 development-progress.md, 실제 Swagger를 기준으로 확인합니다. 실제 Android Real repository와 합의·연결된 계약으로 간주하지 않습니다.

| 영역 | 예정 endpoint | 서버 검증 |
| --- | --- | --- |
| 인증 (BE-05) | POST `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`; GET `/users/me` | 토큰 만료·회전·폐기, userId/role 입력 거부 |
| 가족 (BE-06) | POST `/families`, `/families/:id/invites`, `/invites/accept`; GET `/families/:id` | 서버의 membership·owner 권한 |
| 기록 (BE-12) | CRUD `/families/:id/activities` | 가족 소속, 아이·미디어 소속, 작성자, 중복 키 |
| 동화 (BE-15~18) | `/stories/:id`, `/families/:id/voices`, `/families/:id/stories/:storyId/jobs`, `/story-jobs/:id` | 가족 소속 및 작업·음성·캐스팅 소유권 |
| 커뮤니티 (BE-22~28) | `/activities/:id/review-preview`, `/reviews`, `/reviews/:id/helpful`, `/reviews/:id/reports` | 명시적 공개 동의, 비공개 원본 분리, 작성자·관리자 검증 |

제안 응답은 직접 JSON resource이며 목록은 `{items,nextCursor}`입니다. pagination 기본 20/최대 100, 서버가 opaque cursor를 검증합니다. 인증 Bearer와 UUID path를 사용합니다. 오류 초안은 `{statusCode,code,message}`이며 validation detail에는 비밀번호·토큰·샘플 데이터를 포함하지 않습니다. POST mutation의 `Idempotency-Key`는 사용자/가족/작업에 묶고 다른 payload 재사용은 409로 처리합니다. 이 공통 응답 및 cursor 규칙은 후속 구현에서 실제 DTO·Swagger와 함께 확정해야 합니다.

## 검증

`npm run test:contract`는 TypeScript를 빌드하고 Jest ESM으로 실제 컴파일된 Adapter를 호출합니다. BE-16 기준 26개 테스트가 통과했습니다. 기존 상태·실패·중복·HTTP 오류/보안 검증에 disabled 거부, 요청 키 취소, 늦은 등록 복원 방지를 추가했습니다. HTTP 테스트는 실제 loopback HTTP 서버를 실행합니다. 이는 **로컬 계약 fixture**와의 통합이며 실제 외부 AI/Android E2E가 아닙니다.

기존 Vitest health 테스트를 유지합니다. BE-04 초기에는 Node22.17을 사용했고 BE-05 이후 Node24.22.3으로 검증했습니다. Jest ESM 실행은 Node의 experimental VM modules 플래그를 사용합니다.
