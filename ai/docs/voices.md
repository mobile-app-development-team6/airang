# 목소리 등록·조회·삭제·등록 취소 (AI-03)

백엔드 BE-16이 호출하는 [AI 서비스 HTTP v1 계약](../../backend/docs/ai-contract.md)의 목소리 경로 4개입니다. 모든 경로는 서비스 키가 필요합니다. 이 문서의 검증은 AI-03 때 Mock 공급자로 한 것입니다. Mock의 `ready`는 실제 복제 음성이 만들어졌다는 뜻이 아닙니다. 실제 공급자(ElevenLabs)로 확인한 결과는 [ElevenLabs 문서](elevenlabs.md)에 있습니다.

| Method | `/v1` 경로 | 요청 | 응답 |
| --- | --- | --- | --- |
| POST | `voices` | `{familyId, sampleMediaId, idempotencyKey, sampleBase64, sampleContentType: "audio/wav"}` + `Idempotency-Key` 헤더(선택, 있으면 본문과 같아야 함) | 200 `{voiceId, status}` |
| GET | `voices/:voiceId` | — | 200 `{voiceId, status}` |
| DELETE | `voices/:voiceId` | — | 200 `{voiceId, status: "deleted"}` |
| DELETE | `voice-registrations/:requestKey` | `{familyId}` | 200 `{requestId, status: "cancelled"}` |

`status`는 `pending`, `ready`, `failed`, `deleted`입니다. `failed`일 때는 `errorCode`가 함께 옵니다(계약에 없는 추가 필드이며 백엔드 어댑터는 무시합니다).

## 등록

- `voiceId`는 이 서비스가 만든 불투명한 ID(`v_` + 32자리 16진수)입니다. 공급자의 목소리 ID는 밖으로 내보내지 않습니다. AI-14부터 가족 ID와 멱등 키의 해시로 계산합니다. 기록이 지워져도 같은 요청은 같은 `voiceId`가 됩니다([배포 문서](deployment.md)).
- 같은 가족 · 같은 멱등 키 · 같은 내용의 재요청은 같은 `voiceId`를 돌려주고 공급자를 다시 호출하지 않습니다.
- 같은 키에 내용(가족, `sampleMediaId`, 샘플)이 다르면 409 `IDEMPOTENCY_KEY_REUSED`입니다.
- `failed`인 등록을 같은 키로 다시 요청하면 새로 시도합니다. 백엔드의 retry가 같은 키(목소리 프로필 ID)를 쓰기 때문입니다.
- 공급자가 `VOICE_REGISTER_WAIT_MS`(기본 1초) 안에 끝나지 않으면 `pending`으로 먼저 응답하고 뒤에서 마칩니다. 이후 상태는 GET으로 확인합니다.
  - 백엔드의 요청 제한은 5초이고, 그 안에 녹음을 보내는 시간도 들어갑니다. 넘기면 백엔드가 같은 요청을 세 번까지 다시 보내고, 모두 넘기면 등록이 `failed`가 됩니다.
  - 기본값은 AI-20에서 3초에서 1초로 줄였습니다. 60초 이상의 녹음을 실제 공급자로 등록했을 때 3초 안에 끝난 적이 없어(이 PC에서 3.6~4.4초, 배포 서버에서는 다섯 번 모두 `pending`), 기다려도 첫 응답만 늦어졌습니다([배포 문서](deployment.md#등록의-첫-응답을-빠르게-ai-20)).
  - 바로 끝나는 경우(가짜 공급자, 이미 끝난 요청의 반복)는 기다리지 않고 `ready`로 답합니다.
- 샘플은 PCM WAV여야 하고 길이가 `VOICE_SAMPLE_MIN_SECONDS`~`VOICE_SAMPLE_MAX_SECONDS`(기본 60~120초)여야 합니다. **받는 길이와 닮은 목소리가 되는 길이는 다릅니다.** 사람의 녹음으로 해 본 결과 60초로도 본인이 듣기에 닮지 않았습니다([ElevenLabs 문서](elevenlabs.md#사람의-녹음으로-ai-15)).
- 공급자에게는 `airang-<voiceId>` 라벨만 보냅니다. 가족 ID와 이름은 보내지 않습니다.
- 복제하기 전에 공급자에 같은 라벨의 목소리가 있는지 먼저 봅니다(AI-14). 있으면 그 목소리를 쓰고 새로 만들지 않습니다. 앞선 시도의 응답을 잃었거나 기록이 지워진 경우입니다. 이 조회가 실패하면 복제하지 않고 `failed`로 답합니다.

| 상황 | 상태 | code |
| --- | --- | --- |
| 본문·ID·Base64 형식 오류, 헤더와 본문의 키 불일치 | 400 | `INVALID_REQUEST` |
| WAV가 아님 | 400 | `INVALID_SAMPLE` |
| 샘플이 너무 짧음 / 김 | 400 | `SAMPLE_TOO_SHORT` / `SAMPLE_TOO_LONG` |
| 같은 키에 다른 내용 | 409 | `IDEMPOTENCY_KEY_REUSED` |
| 취소했거나 목소리를 삭제한 키 | 409 | `REGISTRATION_CANCELLED` |
| 본문이 18MB 초과 | 413 | `PAYLOAD_TOO_LARGE` |
| `VOICE_PROVIDER=disabled` | 503 | `PROVIDER_DISABLED` |

400으로 거부한 요청은 기록을 남기지 않으므로, 샘플을 고친 뒤 같은 키를 다시 쓸 수 있습니다. 공급자 호출이 실패한 경우는 200 `failed`로 응답합니다.

## 삭제와 등록 취소

- DELETE는 **공급자가 목소리를 지운 것을 확인한 뒤에만** `deleted`로 응답합니다.
- 삭제를 요청한 순간부터 그 목소리는 쓸 수 없습니다. 공급자 삭제가 실패하면 503 `VOICE_DELETE_FAILED`이고, 그동안 GET은 `failed` + `DELETION_PENDING`으로 답합니다. 다시 DELETE하면 이어서 처리합니다.
- 생성이 진행 중일 때 삭제하면 생성이 끝나기를 기다렸다가 만들어진 목소리까지 지웁니다.
- 이미 삭제된 목소리의 DELETE는 200입니다. 모르는 `voiceId`는 404 `VOICE_NOT_FOUND`입니다(백엔드는 삭제에서 `NOT_FOUND`를 완료로 봅니다).
- **기록에 없는 `voiceId`는 404로 답하기 전에 공급자에 물어봅니다(AI-14).** 공급자가 그 라벨의 목소리를 갖고 있으면 기록을 다시 쓰고 조회 · 삭제를 계속합니다. 공급자에 물어볼 수 없으면 404가 아니라 503 `VOICE_LOOKUP_FAILED`입니다. GET도 같습니다.
- 등록 취소는 응답을 받지 못해 `voiceId`를 모를 때 멱등 키로 지우는 경로입니다. 그 키로 등록된 목소리가 있으면 위와 같이 삭제하고, 없으면 키만 기록해 **늦게 도착한 등록을 409로 막습니다.** 기록이 없을 때는 공급자에 그 요청의 목소리가 있는지 먼저 보고, 있으면 지웁니다.
- 다른 공급자가 만든 목소리는 지웠다고 응답하지 않습니다(503). Mock 목소리는 외부에 남는 것이 없으므로 공급자를 바꾼 뒤에도 삭제할 수 있습니다.

## 저장

- 목소리 기록과 멱등 키는 `AI_DATABASE_PATH`의 SQLite 파일(`node:sqlite`, 추가 의존성 없음)에 저장하며 재시작 후에도 남습니다. 디스크를 지우는 서버에서는 남지 않으며, 그때의 동작은 [배포 문서](deployment.md)에 있습니다.
- **샘플 원본과 `sampleMediaId`는 저장하지 않습니다.** 요청 내용을 구분하는 해시만 남깁니다. 샘플은 공급자 호출이 끝날 때까지만 메모리에 있습니다.
- 생성 도중 프로세스가 종료되면 그 등록은 다음 시작 때 `failed` + `INTERRUPTED`가 되고, 같은 키로 다시 요청할 수 있습니다.
- 스키마는 `src/database/database.ts`의 `MIGRATIONS`에 버전 순서로 추가합니다. 기존 항목은 고치지 않습니다.

## 검증

2026-11-13, Windows 11, Node 24.18.0.

- `npm test` 247개(이번에 88개 추가), `npm run test:e2e` 25개, `npm run typecheck`, `npm run build`, `npx oxlint src/ test/` 통과.
- `test/backend-adapter.e2e-spec.ts`는 **백엔드의 `HttpAiAdapter` 소스를 그대로 불러와** 실제 TCP 소켓으로 이 서비스를 호출합니다. 등록·재요청·조회·삭제·취소와 오류 매핑(`CONFLICT`, `NOT_FOUND`, `INVALID_REQUEST`, `SAMPLE_TOO_SHORT`, `AUTH_FAILED`)을 확인합니다. 너무 짧은 샘플은 백엔드가 `SAMPLE_TOO_SHORT`로 그대로 전달합니다(AI-17에서 테스트를 맞춤). `backend/`가 없는 환경에서는 건너뜁니다.
- 빌드 결과를 파일 DB로 실행해 등록 → 재시작 → 조회·재요청(같은 `voiceId`) → 삭제 → 같은 키 재등록 409 → 취소를 확인했습니다.

## 한계와 남은 일

- 실제 공급자는 AI-10에서 연결했습니다. 실제 복제 · 삭제, 공급자가 늦을 때의 `pending` 흐름, 사람의 녹음으로 만든 목소리의 닮은 정도는 [ElevenLabs 문서](elevenlabs.md)에 있습니다.
- 백엔드 전체(NestJS + PostgreSQL)를 띄운 확인은 AI-06에서 했습니다. [백엔드 연동 문서](backend-integration.md)를 참고하세요.
- 수업 시연을 위한 목소리 등록 최소 길이는 60초입니다. Android는 등록용 녹음에 60~120초, 문장 직접 녹음에 1~120초를 안내합니다. 길이만으로 음질을 보장하지 않습니다.
- 생성 도중 프로세스가 죽으면 공급자에 목소리가 남을 수 있습니다. AI-14에서 `airang-<voiceId>` 라벨로 다시 찾게 했습니다. 같은 요청을 다시 보내거나 그 목소리를 삭제 · 취소하면 남은 목소리를 찾아 쓰거나 지웁니다. 아무 요청도 다시 오지 않으면 그대로 남습니다.
- 공급자 호출의 자동 재시도는 없습니다. 실패하면 `failed`로 답하고 백엔드가 다시 요청합니다.
- 목소리를 지울 때 그 목소리로 만든 문장 오디오까지 지우는 일은 문장 캐시를 만드는 이슈에서 연결합니다.
- 타입 인식 lint(`npm run lint`)는 검증 PC의 Windows 앱 제어 정책 때문에 실행하지 못했습니다.
