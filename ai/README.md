# AIRANG AI

AIRANG 백엔드가 호출하는 AI 서비스입니다. NestJS 12 기반 TypeScript 서버이며, 백엔드의 `AI_ADAPTER=http` 모드가 [AI 서비스 HTTP v1 계약](../backend/docs/ai-contract.md)에 따라 이 서비스를 호출합니다. 앱(Android)은 이 서비스를 직접 호출하지 않습니다.

현재는 서비스 뼈대만 있습니다. 목소리 등록과 동화 음성 생성은 아직 구현 전이며, 실제 음성 공급자도 연결하지 않았습니다.

| 경로 | 인증 | 상태 |
| --- | --- | --- |
| GET `/v1/health` | 없음 | 구현 |
| GET `/v1/status` | 서비스 키 | 구현 |
| POST `/v1/voices`, GET·DELETE `/v1/voices/:voiceId` | 서비스 키 | 예정 |
| DELETE `/v1/voice-registrations/:requestKey` | 서비스 키 | 예정 |
| POST `/v1/story-jobs`, GET `/v1/story-jobs/:jobId` | 서비스 키 | 예정 |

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
| `PORT` | `4000` | 1~65535 사이의 포트 번호. 백엔드 기본 포트(3000)와 겹치지 않게 둡니다. |
| `AI_SERVICE_KEY` | 필수 | 백엔드만 호출할 수 있게 하는 공유 키. 공백 없는 ASCII 16~256자, 운영에서는 32자 이상 |

키는 아래 명령으로 만들 수 있습니다.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

## 인증과 오류 응답

`/v1/health`를 제외한 모든 경로는 `Authorization: Bearer <AI_SERVICE_KEY>` 헤더가 필요합니다. 새 경로를 추가하면 기본으로 인증이 걸리고, 열어 둘 경로에만 `@Public()`을 붙입니다.

오류는 백엔드 API와 같은 형식입니다.

```json
{ "statusCode": 401, "code": "AUTH_REQUIRED", "message": "Service key required" }
```

| 상황 | 상태 | code |
| --- | --- | --- |
| 헤더가 없거나 `Bearer` 형식이 아님 | 401 | `AUTH_REQUIRED` |
| 키가 틀림 | 401 | `AUTH_FAILED` |
| 없는 경로 | 404 | `NOT_FOUND` |
| 처리하지 못한 내부 오류 | 500 | `INTERNAL_ERROR` |

키와 내부 오류의 상세 내용은 응답과 로그에 남기지 않습니다. 백엔드 어댑터는 401을 `AUTH_FAILED`로 처리합니다.

## 백엔드와 연결

백엔드 `.env`에서 아래처럼 설정합니다. `AI_API_KEY`는 이 서비스의 `AI_SERVICE_KEY`와 같은 값입니다.

```bash
AI_ADAPTER=http
AI_BASE_URL=http://127.0.0.1:4000/v1/
AI_API_KEY=<AI_SERVICE_KEY와 같은 값>
AI_ALLOW_LOCAL_HTTP=true
```

목소리·동화 경로가 구현되기 전에는 백엔드의 AI 요청이 404로 실패합니다. 그동안은 백엔드를 `AI_ADAPTER=mock`으로 두고 개발합니다.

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
- 키 확인: `GET http://localhost:4000/v1/status` + `Authorization` 헤더 → `{"service":"airang-ai","contractVersion":"v1"}`

`npm run lint`는 백엔드와 같은 `oxlint --type-aware`입니다. 타입 인식 검사는 서명되지 않은 `tsgolint.exe`를 실행하므로, Windows 앱 제어 정책이 켜진 PC에서는 차단될 수 있습니다. 그 경우 `npx oxlint src/ test/`로 일반 규칙만 확인할 수 있습니다.
