# 동화 생성 작업 (AI-05)

백엔드 BE-17이 호출하는 [AI 서비스 HTTP v1 계약](../../backend/docs/ai-contract.md)의 마지막 두 경로입니다. 문장 묶음을 받아 [문장 음성 캐시](sentence-audio.md)로 하나씩 만들고, 문장별 상태와 오디오 링크를 돌려줍니다. 이것으로 계약의 6개 경로가 모두 구현되었습니다. **실제 음성 공급자는 아직 연결하지 않았고 Mock 공급자로만 검증했습니다.**

| Method | `/v1` 경로 | 요청 | 응답 |
| --- | --- | --- | --- |
| POST | `story-jobs` | `{familyId, storyId, idempotencyKey, sentences: [{sentenceId, text, voiceId}]}` + `Idempotency-Key` 헤더(선택, 있으면 본문과 같아야 함) | 200 `{jobId, status, sentences}` |
| GET | `story-jobs/:jobId` | — | 200 `{jobId, status, sentences}` |

`voiceId`는 `POST /v1/voices`가 돌려준 값입니다. 응답의 `sentences`는 요청한 순서 그대로입니다.

```json
{
  "jobId": "j_0f6c…",
  "status": "running",
  "sentences": [
    {
      "sentenceId": "s1",
      "status": "completed",
      "audioUrl": "https://…/v1/audio/<cacheKey>.wav?expires=…&signature=…",
      "expiresAt": "2026-11-13T10:05:00.000Z",
      "durationMs": 990
    },
    { "sentenceId": "s2", "status": "pending" },
    { "sentenceId": "s3", "status": "failed", "errorCode": "VOICE_NOT_READY" }
  ]
}
```

## 상태

| 작업 `status` | 뜻 |
| --- | --- |
| `queued` | 모든 문장이 `pending` |
| `running` | 일부 문장이 아직 `pending` (끝난 문장은 이미 링크가 있음) |
| `completed` | 모든 문장이 `completed` |
| `failed` | 모든 문장이 `failed` |
| `partial` | 생성이 끝났고 일부 문장이 `failed` |

- 완료된 문장에만 `audioUrl`과 `expiresAt`이 있습니다. 링크는 조회할 때마다 새로 서명하며 `AUDIO_URL_TTL_SECONDS`(기본 300초) 뒤 만료됩니다.
- 실패한 문장에는 `errorCode`가 있습니다. 한 문장이 실패해도 나머지는 계속 만듭니다.
- `durationMs`는 오디오의 실제 길이입니다. **계약에 없는 추가 필드이고 지금 백엔드 어댑터는 버립니다.** 타임라인(문장 시작 시각)을 서버에서 계산하려면 계약에 올려야 합니다.

| 문장 `errorCode` | 원인 |
| --- | --- |
| `VOICE_NOT_READY` | 모르는 목소리이거나 아직 준비 중 · 실패 · 삭제된 목소리 |
| `VOICE_PROVIDER_CHANGED` | 다른 공급자가 만든 목소리 |
| `UNAVAILABLE`, `TIMEOUT`, `RATE_LIMITED` | 공급자 오류. 3번 재시도한 뒤에도 실패 |
| `AUTH_FAILED`, `QUOTA_EXCEEDED`, `INVALID_TEXT`, `VOICE_NOT_FOUND` | 재시도해도 소용없는 공급자 오류. `QUOTA_EXCEEDED`는 공급자 계정의 요금제가 요청을 받아 주지 않는 경우입니다(크레딧 소진 등). |
| `INTERRUPTED` | 생성 도중 서비스가 재시작됨 |
| `AUDIO_REMOVED` | 완료됐지만 목소리가 삭제되어 오디오가 지워짐 |

## 동작

- **바로 응답합니다.** 생성은 뒤에서 진행하고, 요청은 `JOB_SUBMIT_WAIT_MS`(기본 1초)만 기다린 뒤 그때까지의 상태로 답합니다. 백엔드의 요청 제한이 5초이기 때문입니다. 모든 문장이 캐시에 있으면 첫 응답부터 `completed`입니다.
- **문장은 요청한 순서대로 만듭니다.** 공급자 동시 호출은 3개이고 순서를 지키므로 앞 페이지 문장부터 준비됩니다.
- **멱등 처리.** 같은 가족 · 같은 멱등 키 · 같은 내용의 재요청은 같은 `jobId`와 현재 상태를 돌려주고 다시 만들지 않습니다. 같은 키에 내용(가족, 동화, 문장 · 목소리 · 순서)이 다르면 409 `IDEMPOTENCY_KEY_REUSED`입니다.
- **실패한 문장의 재시도는 새 키로 합니다.** 백엔드는 시도(attempt)마다 새 ID를 멱등 키로 보내고, 재시도 때는 실패한 문장만 보냅니다. 이미 만든 문장은 캐시에서 나오므로 공급자를 다시 부르지 않습니다.
- **목소리가 삭제되면** 그 목소리로 만든 오디오가 지워지고, 이후 조회에서 해당 문장은 링크 없이 `failed` + `AUDIO_REMOVED`로 바뀝니다.
- 작업이 끝나면 서버 로그에 한 줄을 남깁니다. 문장 수와 횟수만 있고 문장 내용 · 가족 ID는 없습니다.

  ```
  [StoryJobsService] job j_…: 4 sentences, 3 generated (36 characters), 1 from cache, 0 failed
  ```

  괄호 안은 공급자가 새로 읽은 문장의 글자 수입니다(AI-25). 실제 공급자가 요금을 매기는 양이고, 캐시에서 온 문장은 들어가지 않습니다.

| 상황 | 상태 | code |
| --- | --- | --- |
| 본문 · ID 형식 오류, 문장 0개 또는 500개 초과, 문장 2,000자 초과, 합계 100,000자 초과, 중복 `sentenceId`, 헤더와 본문의 키 불일치 | 400 | `INVALID_REQUEST` |
| 모르는 `jobId` | 404 | `JOB_NOT_FOUND` |
| 같은 키에 다른 내용 | 409 | `IDEMPOTENCY_KEY_REUSED` |
| `VOICE_PROVIDER=disabled` | 503 | `PROVIDER_DISABLED` |
| 백엔드가 받지 않을 오디오 주소(`AUDIO_PUBLIC_BASE_URL`이 HTTPS가 아니거나 기본 포트가 아님) | 503 | `AUDIO_ADDRESS_NOT_USABLE` |

- `AUDIO_ADDRESS_NOT_USABLE`은 문장을 하나도 만들기 전에 나옵니다(AI-23). 백엔드는 완성된 문장의 링크가 HTTPS · 443 · 허용한 호스트일 때만 받으므로, 만들어도 작업 전체가 거절되기 때문입니다. 기록을 남기지 않으므로 주소를 고친 뒤 같은 키로 다시 요청할 수 있습니다. 이미 만들어진 작업의 조회와 같은 키의 재요청은 그대로 답합니다.
- 응답의 `message`에 고칠 설정이 적혀 있습니다. 직접 올린 503의 `message`는 그대로 나가고, 그 밖의 5xx는 `Internal server error`로 가립니다.
- `ALLOW_LOCAL_AUDIO_LINKS=true`면 이 확인을 하지 않습니다. 백엔드 없이 이 서비스만 쓸 때의 값입니다([QA 반영 문서](qa-2026-11-21.md#q34-백엔드가-받지-않을-오디오-주소)).

## 저장

- 작업과 문장별 상태는 SQLite의 `story_jobs`, `story_job_sentences`에 저장합니다(스키마 3판, 기존 DB는 자동으로 올라갑니다).
- **문장 원문은 저장하지 않습니다.** 문장 ID · 목소리 ID · 상태 · 오디오 파일 이름만 남깁니다.
- 그래서 생성 도중 재시작되면 이어서 만들 수 없습니다. 끝나지 못한 문장은 다음 시작 때 `failed` + `INTERRUPTED`가 되고, 끝난 문장은 그대로 남습니다. 백엔드가 실패한 문장을 다시 요청하면 됩니다.

## 검증

2026-11-13, Windows 11, Node 24.18.0.

- `npm test` 391개(이번에 55개 추가), `npm run test:e2e` 44개(13개 추가), `npm run typecheck`, `npm run build`, `npx oxlint src/ test/` 통과.
- `test/backend-adapter.e2e-spec.ts`: **백엔드의 `HttpAiAdapter` 소스로** 작업 생성 · 재전송 · 조회와 `completed` / `failed` / `partial` 응답, 오류 매핑(`CONFLICT`, `NOT_FOUND`)을 실제 TCP 소켓으로 확인했습니다. 어댑터가 응답 형식을 모두 검증하므로 계약 불일치는 여기서 실패합니다. 목소리 경로까지 합쳐 14개입니다.
- 같은 테스트에서, 백엔드가 `AI_AUDIO_HOSTS`에 오디오 호스트를 넣지 않으면 `INVALID_RESPONSE`로 거부하는 것도 확인했습니다.
- 빌드 결과를 실제 HTTP로 구동해 확인했습니다: 목소리 2개 등록 → 작업 생성(4문장 `completed`) → 서비스 키 없이 링크 재생(200, WAV 990ms) → 구간 요청(206) → 서명 없는 요청(403) → 재시작 → 작업 조회(`completed` 유지) → 목소리 삭제 → 해당 문장 `AUDIO_REMOVED`, 링크 404.
- 그때의 서버 로그입니다. 같은 책을 다시 요청하면 공급자 호출이 0회이고, 호랑이 역할의 목소리만 바꾸면 그 문장 2개만 만듭니다.

  ```
  4 sentences, 4 generated, 0 from cache, 0 failed
  4 sentences, 0 generated, 4 from cache, 0 failed
  4 sentences, 2 generated, 2 from cache, 0 failed
  ```

- 코드를 일부러 망가뜨려(진행 중 상태 제거, 지워진 오디오에도 링크 발급) 테스트가 실패하는 것을 확인하고 되돌렸습니다.

## 한계와 남은 일

- 실제 공급자는 AI-10에서 연결했고, 배포한 두 서버로 네 문장 동화를 만들어 재생까지 확인했습니다([배포 문서](deployment.md)). 긴 동화와 공급자가 느릴 때의 `queued` → `running` 흐름은 실제 공급자로 보지 못했습니다.
- **AI 서비스가 작업 기록을 잃으면**(디스크가 없는 서버의 재시작) 조회가 404 `JOB_NOT_FOUND`가 됩니다. 그 뒤 백엔드가 어떻게 하는지는 [배포 문서](deployment.md#작업-기록을-잃은-뒤-ai-25)에 있습니다.
- 백엔드 전체(NestJS + PostgreSQL)를 띄운 확인은 AI-06에서 했습니다. 백엔드의 재조회와 재시도가 이 경로와 맞물리는 것을 확인했고, 결과는 [백엔드 연동 문서](backend-integration.md)에 있습니다.
- **오디오 주소.** 백엔드는 HTTPS이고 `AI_AUDIO_HOSTS`에 있는 호스트의 링크만 받습니다. 로컬 HTTP 주소로는 연결되지 않습니다. 방법은 [문장 음성 문서](sentence-audio.md)에 있습니다.
- 속도(`speed`)는 계약에 없어 항상 1.0으로 만듭니다.
- 작업 기록을 지우는 기능이 없습니다. 오래된 작업 행이 계속 쌓입니다.
- 진행 중 작업은 프로세스 하나 안에서만 관리합니다. 서버를 여러 대 띄우는 구성은 고려하지 않았습니다.
- 타입 인식 lint(`npm run lint`)는 검증 PC의 Windows 앱 제어 정책 때문에 실행하지 못했습니다.
