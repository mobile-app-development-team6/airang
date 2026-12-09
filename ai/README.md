# AIRANG AI

AIRANG 백엔드가 호출하는 AI 서비스입니다. NestJS 12 기반 TypeScript 서버이며, 백엔드의 `AI_ADAPTER=http` 모드가 [AI 서비스 HTTP v1 계약](../backend/docs/ai-contract.md)에 따라 이 서비스를 호출합니다. 앱(Android)은 이 서비스를 직접 호출하지 않습니다.

계약의 6개 경로(목소리 4개, 동화 생성 작업 2개)와 오디오 링크를 모두 구현했습니다. 음성 공급자는 Mock과 ElevenLabs 두 가지입니다. Mock의 오디오는 사람 목소리가 아니라 신호음입니다. ElevenLabs는 실제 서비스로 목소리 만들기 · 읽기 · 삭제를 확인했고, 확인한 범위는 [docs/elevenlabs.md](docs/elevenlabs.md)에 있습니다. **사람의 녹음(5초~2분)으로 만든 목소리는 본인이 듣기에 닮지 않았습니다.** 23초보다 60초가 나았고 60초와 2분은 비슷했습니다. ElevenLabs는 1분 이상을 요구합니다.

계약에 없는 추가 경로로 놀이 기록을 세 문장 이야기로 바꾸는 `short-stories`가 있습니다. 기본값은 템플릿으로 답하고, `STORY_WRITER=openai`로 켜면 OpenAI 모델이 씁니다. 백엔드에는 이 경로를 부르는 코드가 아직 없습니다.

| 경로 | 인증 | 상태 |
| --- | --- | --- |
| GET `/v1/health` | 없음 | 구현. `simulated`로 지금 목소리가 신호음(Mock)인지 알려 줍니다. |
| GET `/v1/status` | 서비스 키 | 구현 |
| POST `/v1/voices`, GET·DELETE `/v1/voices/:voiceId` | 서비스 키 | 구현 ([상세](docs/voices.md)) |
| DELETE `/v1/voice-registrations/:requestKey` | 서비스 키 | 구현 ([상세](docs/voices.md)) |
| GET `/v1/audio/:file` | URL 서명 | 구현 ([상세](docs/sentence-audio.md)) |
| POST `/v1/story-jobs`, GET `/v1/story-jobs/:jobId` | 서비스 키 | 구현 ([상세](docs/story-jobs.md)) |
| POST `/v1/short-stories`, DELETE `/v1/short-stories/:requestKey` | 서비스 키 | 구현, 계약 외 추가 경로 ([상세](docs/short-stories.md)) |

HTTP 경로와 별개로, 동화 원문을 문장·페이지·화자로 나누는 [대사 파서와 정답 데이터](docs/story-parser.md)가 `src/parser/`와 `seed/stories/`에 있습니다. 서버 실행과 무관한 오프라인 도구입니다.

## 요구 환경

- Node.js 24.15.0 이상 (이번 검증: 24.18.0)
- npm 11 이상 (이번 검증: 11.16.0)

## 로컬 실행

저장소의 `ai/`에서 실행합니다.

```bash
cd ai
npm ci
cp .env.example .env
npm run start:dev
```

Windows PowerShell에서는 `Copy-Item .env.example .env`를 사용합니다. `.env`는 Git에 포함되지 않습니다. `AI_SERVICE_KEY`를 채우지 않으면 서버가 뜨지 않습니다.

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, `production` 중 하나 |
| `PORT` | `4000` | 1~65535 사이의 포트 번호. 백엔드 기본 포트(3000)와 겹치지 않게 둡니다. 이 표의 숫자 값은 모두 숫자만 적습니다(`0x40`, `1e3`은 거절). 비워 두면 기본값입니다. |
| `AI_SERVICE_KEY` | 필수 | 백엔드만 호출할 수 있게 하는 공유 키. 공백 없는 ASCII 16~256자, 운영에서는 32자 이상 |
| `VOICE_PROVIDER` | 코드 기본 `disabled`, 예제 `mock` | 음성 공급자. `disabled`, `mock`, `elevenlabs` 중 하나. `mock`은 개발/테스트 전용이며 운영에서는 서버가 뜨지 않습니다. |
| `ELEVENLABS_API_KEY` | 없음 | `VOICE_PROVIDER=elevenlabs`일 때 필수. `ai/.env`에만 두고 커밋하지 않습니다. |
| `ELEVENLABS_MODEL` | `eleven_v4_turbo` | ElevenLabs에서 문장을 읽는 모델 |
| `ELEVENLABS_BASE_URL` | `https://api.elevenlabs.io` | ElevenLabs API 주소. https만 받습니다. |
| `ELEVENLABS_TIMEOUT_MS` | `30000` | ElevenLabs 요청 하나의 제한 시간(ms). 1000~120000 |
| `AI_DATABASE_PATH` | `.data/ai.sqlite` | 목소리 · 작업 · 이야기 기록과 멱등 키를 저장하는 SQLite 파일. 없으면 만들고, `.data/`는 Git에 포함되지 않습니다. `:memory:`는 테스트용입니다. |
| `MOCK_SYNTHESIS_DELAY_MS` | `0` | `mock` 전용. 문장 하나를 만드는 데 걸리는 시간(ms)을 흉내 냅니다. 0~10000 |
| `MOCK_FAIL_TEXT` | (없음) | `mock` 전용. 이 글이 든 문장은 매번 실패합니다. 일부 문장만 만들어진 동화를 재현할 때 씁니다. 200자 이하 |
| `VOICE_SAMPLE_MIN_SECONDS` | `60` | 목소리 샘플의 최소 길이(초). 1~300. 앱과 백엔드도 등록용 녹음을 60초부터 받습니다. 받는 길이일 뿐이고 닮은 정도를 보장하지 않습니다([docs/elevenlabs.md](docs/elevenlabs.md)). |
| `VOICE_SAMPLE_MAX_SECONDS` | `120` | 목소리 샘플의 최대 길이(초). 1~300 |
| `VOICE_RECORDS_DURABLE` | `true` | `false`는 다시 시작할 때마다 기록이 지워지는 서버입니다. 그때 `mock`과 `disabled`는 기록에 없는 목소리를 404가 아니라 503 `VOICE_LOOKUP_FAILED`로 답합니다. Render에서는 시작 스크립트가 `false`로 둡니다. [docs/deployment.md](docs/deployment.md#물어볼-곳이-없는-공급자-ai-25) |
| `AI_AUDIO_DIR` | `.data/audio` | 생성한 문장 오디오를 저장하는 폴더 |
| `AUDIO_PUBLIC_BASE_URL` | `http://localhost:<PORT>/v1` | 플레이어가 오디오를 받는 주소. 백엔드는 HTTPS · 기본 포트 · `AI_AUDIO_HOSTS`에 있는 호스트의 링크만 받습니다. 그렇지 않은 주소면 동화 작업을 문장을 만들기 전에 거절합니다(기본값도 거절됩니다). 경로는 `/v1`로 끝나야 하고, 아니면 서버가 뜨지 않습니다(링크가 모두 404가 되기 때문). 운영에서는 https 필수. `.env.example`의 값은 백엔드 예시와 맞춘 `https://audio.example.invalid/v1`입니다. |
| `ALLOW_LOCAL_AUDIO_LINKS` | `false` | `true`면 위 확인을 하지 않고 HTTP 주소로도 동화를 만듭니다. 백엔드 없이 이 서비스만 쓸 때의 값이고, 백엔드는 그 링크를 받지 않습니다. 운영에서는 켤 수 없습니다. |
| `AUDIO_URL_TTL_SECONDS` | `300` | 오디오 링크 유효 시간(초). 30~3600 |
| `KEEP_AWAKE_MINUTES` | `0` | 0이 아니면 그 간격(분)으로 `AUDIO_PUBLIC_BASE_URL`의 `/health`를 요청해 무료 호스트가 서비스를 재우지 않게 합니다. 0~14. [docs/deployment.md](docs/deployment.md) |
| `TTS_CONCURRENCY` | `3` | 공급자 동시 호출 수. 1~10 |
| `TTS_RETRY_BASE_MS` | `1000` | 첫 재시도 전 대기(ms). 이후 두 배씩 늘려 3번 재시도. 공급자가 `Retry-After`로 더 길게 요청하면 그만큼(최대 30초) 기다립니다. 0~10000 |
| `JOB_SUBMIT_WAIT_MS` | `1000` | 동화 작업 요청이 응답 전에 기다리는 시간(ms). 0~4500 |
| `VOICE_REGISTER_WAIT_MS` | `1000` | 등록 요청이 공급자를 기다리는 시간(ms). 넘으면 `pending`으로 응답합니다. 60초 이상의 녹음은 3초 안에 끝난 적이 없어 짧게 둡니다. 0~4500 |
| `STORY_WRITER` | `disabled` | 세 문장 이야기 작성기. `disabled`는 템플릿으로 답합니다. `mock`은 개발/테스트 전용이며 운영에서는 서버가 뜨지 않습니다. `openai`는 OpenAI 모델이 쓰고 키가 필요합니다. |
| `OPENAI_API_KEY` | 없음 | `STORY_WRITER=openai`일 때 필수. `ai/.env`에만 두고 커밋하지 않습니다. |
| `OPENAI_MODEL` | `gpt-6-luna` | 이야기를 쓰는 OpenAI 모델 |
| `OPENAI_REASONING_EFFORT` | `none` | 모델이 쓰기 전에 생각하는 정도. `none`/`minimal`/`low`/`medium`/`high` |
| `OPENAI_BASE_URL` | `https://api.openai.com` | OpenAI API 주소. https만 받습니다. |
| `STORY_WRITER_TIMEOUT_MS` | `3000` | 작성기를 기다리는 시간(ms). 넘으면 템플릿으로 답합니다. 100~4500 |

키는 아래 명령으로 만들 수 있습니다.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

## 음성 공급자

외부 음성 서비스 호출은 `src/provider/`의 `VoiceProvider` 인터페이스 뒤에만 둡니다. 목소리 만들기(`cloneVoice`), 목소리 삭제(`deleteVoice`), 이름으로 목소리 찾기(`findVoices`), 문장 합성(`synthesize`) 네 가지입니다. 공급자를 바꾸려면 이 인터페이스의 구현을 하나 추가합니다.

| `VOICE_PROVIDER` | 동작 |
| --- | --- |
| `disabled` | 만들기 · 삭제 · 합성을 `UNAVAILABLE`로 거부합니다. 공급자 없이도 서버는 뜹니다. 보관하는 목소리가 없어, 기록에 없는 목소리에 대해서는 답하지 못합니다. |
| `mock` | 키 없이 동작합니다. **사람 목소리를 복제하지 않고**, 목소리마다 높이가 다른 신호음 WAV를 돌려줍니다. 글자 수와 속도에 따라 길이가 달라집니다. 상태는 메모리에만 있어 재시작하면 사라집니다. |
| `elevenlabs` | 샘플을 ElevenLabs에 보내 목소리를 만들고 그 목소리로 문장을 읽습니다. 키가 필요하고 호출마다 크레딧이나 목소리 자리를 씁니다. [docs/elevenlabs.md](docs/elevenlabs.md) |

Mock은 실제 공급자가 실패했을 때의 대체로 쓰지 않으며, `GET /v1/health`(키 없음)와 `GET /v1/status`의 `simulated: true`로 구분할 수 있습니다.

목소리 녹음과 문장이 어디로 가고 어디에 남는지는 [목소리 데이터 문서](docs/voice-data.md)에 있습니다.

공급자 오류는 `ProviderError`의 코드로 통일합니다. `UNAVAILABLE`, `TIMEOUT`, `RATE_LIMITED`는 다시 시도할 수 있는 오류이고, `AUTH_FAILED`, `QUOTA_EXCEEDED`, `INVALID_SAMPLE`, `INVALID_TEXT`, `VOICE_NOT_FOUND`는 아닙니다. 오류 메시지에는 코드만 담아 공급자 응답이나 키가 새지 않게 합니다.

테스트에서는 `MockVoiceProvider`의 `callCount()`로 호출 횟수를 세고 `failNext()`로 실패를 주입합니다.

## 이야기 작성기

LLM 호출은 `src/short-stories/`의 `StoryWriter` 인터페이스 뒤에만 둡니다. 규칙과 기록을 받아 글을 돌려주는 `write()` 하나이며, 실제 구현은 OpenAI 작성기 하나이고, 다른 모델을 붙이려면 이 인터페이스의 구현을 하나 추가합니다.

| `STORY_WRITER` | 동작 |
| --- | --- |
| `disabled` | 작성기를 부르지 않고 팀이 쓴 템플릿 12종으로 답합니다. |
| `mock` | 키 없이 동작합니다. **글을 쓰지 않고** 아이 이름만 넣은 같은 세 문장을 돌려줍니다. |
| `openai` | OpenAI 모델이 씁니다. `OPENAI_API_KEY`가 필요하고 요청마다 요금이 나갑니다. 아이 별명 · 나이 · 놀이 이름 · 반응 · 부모의 한 줄이 OpenAI로 전송됩니다. 실제 서비스로 확인한 결과는 [OpenAI 문서](docs/openai.md)에 있습니다. |

음성 공급자와 달리, 작성기가 꺼져 있거나 늦거나 답이 규칙에 맞지 않아도 요청은 실패하지 않고 템플릿으로 답합니다. 응답의 `source`가 `llm`인지 `template`인지로 구분합니다. 템플릿, 답 검사 규칙, 저장 방식은 [세 문장 이야기 문서](docs/short-stories.md)에 있습니다.

## 인증과 오류 응답

`/v1/health`와 `/v1/audio/:file`을 제외한 모든 경로는 `Authorization: Bearer <AI_SERVICE_KEY>` 헤더가 필요합니다. 오디오 경로는 플레이어가 직접 받으므로 URL의 서명과 만료 시각으로 확인합니다. 새 경로를 추가하면 기본으로 인증이 걸리고, 열어 둘 경로에만 `@Public()`을 붙입니다.

오류는 백엔드 API와 같은 형식입니다.

```json
{ "statusCode": 401, "code": "AUTH_REQUIRED", "message": "Service key required" }
```

| 상황 | 상태 | code |
| --- | --- | --- |
| 헤더가 없거나 `Bearer` 형식이 아님 | 401 | `AUTH_REQUIRED` |
| 키가 틀림 | 401 | `AUTH_FAILED` |
| 압축한 본문(`Content-Encoding`) | 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 목소리 등록이 아닌 요청의 본문이 1MB 초과이거나 길이를 밝히지 않음 | 413 | `PAYLOAD_TOO_LARGE` |
| 없는 경로 | 404 | `NOT_FOUND` |
| 백엔드가 받지 않을 오디오 주소로 동화 작업을 요청 | 503 | `AUDIO_ADDRESS_NOT_USABLE` |
| 처리하지 못한 내부 오류 | 500 | `INTERNAL_ERROR` |

본문이 있는 요청은 **본문을 읽기 전에** 키를 확인합니다(AI-25). 키가 없으면 본문을 해석하지 않고 401로 답합니다. 본문을 받는 경로 가운데 키 없이 열린 것은 없습니다.

키와 내부 오류의 상세 내용은 응답과 로그에 남기지 않습니다. 처리하지 못한 오류는 오류의 종류와 던져진 위치만 로그에 남깁니다. 이 서비스가 코드와 함께 직접 올린 503(`PROVIDER_DISABLED`, `AUDIO_ADDRESS_NOT_USABLE` 등)은 운영자가 고칠 것을 알 수 있도록 `message`를 그대로 내보냅니다. 백엔드 어댑터는 401을 `AUTH_FAILED`로 처리합니다.

## 백엔드와 연결

백엔드 `.env`에서 아래처럼 설정합니다. `AI_API_KEY`는 이 서비스의 `AI_SERVICE_KEY`와 같은 값입니다.

```bash
AI_ADAPTER=http
AI_BASE_URL=http://127.0.0.1:4000/v1/
AI_API_KEY=<AI_SERVICE_KEY와 같은 값>
AI_ALLOW_LOCAL_HTTP=true
# 이 서비스의 AUDIO_PUBLIC_BASE_URL에 든 호스트. 두 .env.example의 값이 서로 맞습니다.
AI_AUDIO_HOSTS=audio.example.invalid
```

목소리와 동화 작업 경로는 두 가지로 검증합니다.

- `test/backend-adapter.e2e-spec.ts`: 백엔드의 `HttpAiAdapter` 코드로 직접 호출합니다. `npm run test:e2e`에 포함됩니다.
- `npm run integration:backend`: 백엔드 전체(NestJS + PostgreSQL)와 이 서비스를 실제로 띄우고 백엔드의 공개 API로 가입부터 동화 생성까지 실행합니다. PostgreSQL과 백엔드 빌드가 필요하며, 준비 방법과 결과는 [백엔드 연동 문서](docs/backend-integration.md)에 있습니다. 음성 공급자는 Mock입니다. 받지 않을 주소(`local`), 한 문장만 실패(`partial`), 링크 만료 뒤 다시 만들기(`expiry`) 상황도 함께 실행합니다. ElevenLabs를 켜고 같은 경로를 도는 상황(`real`)은 글자를 쓰므로 따로 이름을 적어 실행하며, 방법은 같은 문서에 있습니다.

백엔드는 오디오 링크가 HTTPS · 기본 포트 · `AI_AUDIO_HOSTS`에 있는 호스트일 때만 받습니다. 그래서 이 서비스의 `AUDIO_PUBLIC_BASE_URL`과 백엔드의 `AI_AUDIO_HOSTS`는 한 쌍으로 맞춰야 합니다.

- 주소가 HTTPS가 아니거나 기본 포트가 아니면 이 서비스가 동화 작업을 **문장을 만들기 전에** 503 `AUDIO_ADDRESS_NOT_USABLE`로 거절합니다. 시작할 때의 경고, `GET /v1/status`의 `audioLinks`, 거절 응답과 로그에 고칠 설정이 적혀 있습니다.
- 호스트가 백엔드 목록과 어긋난 것은 이 서비스가 알 수 없습니다. `npm run check:audio-address`가 `ai/.env`와 `../backend/.env`를 함께 읽어 확인합니다.
- 두 `.env.example`의 값(`audio.example.invalid`)으로는 작업이 완성되지만 링크는 열리지 않습니다(없는 이름). 기기에서 들으려면 배포하거나 터널을 써서 실제 HTTPS 주소를 넣어야 합니다.

설정 표와 QA에서 요청받은 예시(부분 실패, 만료 뒤 재생성, 등록용 샘플)는 [QA 반영 문서](docs/qa-2026-11-21.md)에, 연동 확인의 결과는 [백엔드 연동 문서](docs/backend-integration.md)에 있습니다. 2026-11-22 전체 QA에서 나온 AI 항목 14개의 조치는 [QA(2026-11-22) 반영 문서](docs/qa-2026-11-22.md)에 있습니다.

## 배포

백엔드와 같은 방식(Render 무료 서버, Docker)으로 올릴 수 있게 `Dockerfile`, `render.yaml`, 시작 스크립트(`scripts/start-hosted.mjs`)를 두었습니다. **2026-11-19에 Render에 올렸고**(`https://airang-ai.onrender.com`), **2026-11-20에 배포된 백엔드와 연결됐습니다.** 배포된 백엔드의 공개 API로 가입부터 목소리 등록, 동화 생성, 링크 재생, 삭제까지 한 번 실행해 모두 통과했습니다(사람의 녹음 65초, 네 문장 동화). 에뮬레이터의 앱에서도 네 문장이 재생됐습니다. 실제 휴대폰에서의 재생은 아직 보지 못했습니다. 환경 변수, 순서, 백엔드에서 바꿀 값, 올린 결과는 [배포 문서](docs/deployment.md)에 있습니다.

같은 확인은 `npm run integration:hosted -- --sample <녹음.wav>`로 다시 할 수 있습니다. 시험 계정을 만들어 목소리를 등록하고 지우며, 글자를 쓰지 않습니다. `--spend`를 붙이면 동화까지 만들고 글자를 씁니다(네 문장에 약 17). `--rehearsal`은 앱으로 부분 실패와 링크 만료를 확인하려고 배포 서버를 잠시 Mock으로 바꿨을 때 쓰는 점검입니다. 첫 문장이 실패한 작업, 만료, 다시 준비까지 글자를 쓰지 않고 확인합니다([배포 문서](docs/deployment.md#부분-실패와-링크-만료를-배포-서버에서-연습하기-ai-24)).

```bash
docker build -t airang-ai .
```

무료 서버는 쉬었다 깨어날 때마다 디스크를 지웁니다. 만든 오디오와 작업 기록은 사라지고, 목소리 기록은 ElevenLabs의 목소리 목록에서 다시 찾습니다. 기록에 없는 목소리를 ElevenLabs에 확인하지 못했을 때는 404가 아니라 503 `VOICE_LOOKUP_FAILED`로 답합니다.

`KEEP_AWAKE_MINUTES`를 넣으면 서비스가 그 간격으로 자기 공개 주소의 상태 확인을 요청해 잠들지 않게 합니다. 기본은 꺼짐이고, 켜면 호스트의 무료 실행 시간을 한 달 내내 씁니다. Render에서 한 번 쟀을 때는 26분 동안 요청이 없어도 잠들지 않았습니다.

## 확인 및 빌드

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
npm run -s story:report
```

`story:report`는 동화별로 파서 결과와 정답의 일치율을 출력합니다.

서버 실행 후:

- Health: `GET http://localhost:4000/v1/health` → `{"status":"ok","service":"airang-ai"}`
- 키 확인: `GET http://localhost:4000/v1/status` + `Authorization` 헤더 → `{"service":"airang-ai","contractVersion":"v1","voiceProvider":"mock","simulated":true,"storyWriter":"disabled","audioLinks":{"host":"audio.example.invalid","storyJobs":"accepted","problem":null}}`

`npm run lint`는 백엔드와 같은 `oxlint --type-aware`입니다. 타입 인식 검사는 서명되지 않은 `tsgolint.exe`를 실행하므로, Windows 앱 제어 정책이 켜진 PC에서는 차단될 수 있습니다. 그 경우 `npx oxlint src/ test/`로 일반 규칙만 확인할 수 있습니다.
