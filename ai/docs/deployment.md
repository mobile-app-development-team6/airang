# 배포 준비 (AI-14)

AI 서비스를 백엔드와 같은 방식(Render 무료 서버, Docker)으로 올릴 수 있게 준비한 내용입니다.

**Render에는 아직 올리지 않았습니다.** 이미지 빌드와 실행, 디스크가 지워진 뒤의 동작은 이 PC의 Docker에서 가짜 ElevenLabs 서버로 확인했습니다. 이름으로 목소리를 다시 찾는 것은 실제 ElevenLabs로도 확인했습니다. Render에서만 볼 수 있는 것은 [확인하지 못한 것](#확인하지-못한-것)에 적었습니다.

## 추가한 파일

| 파일 | 내용 |
| --- | --- |
| `ai/Dockerfile` | 빌드 단계와 실행 단계를 나눈 이미지. 백엔드와 같은 `node:24.22.3-bookworm-slim`, `node` 사용자로 실행, 381MB |
| `ai/.dockerignore` | `.env`, `.data`, `node_modules` 등이 이미지에 들어가지 않게 함 |
| `ai/render.yaml` | Render 설정. Free, Singapore, 수동 배포, 상태 확인 `/v1/health` |
| `ai/scripts/start-hosted.mjs` | 시작 스크립트. 오디오 주소를 Render가 알려 주는 주소로 채우고, 백엔드에 넣을 값을 로그에 한 줄로 남김 |

## 무료 서버에서 달라지는 것

Render 무료 웹 서비스는 **재배포 · 재시작 · 휴면 때마다 디스크를 지웁니다.** 요청이 15분 동안 없으면 휴면하고, Render가 언제든 재시작할 수 있습니다. 디스크를 붙이는 것은 유료 서비스만 됩니다([Render 문서](https://render.com/docs/free)).

AI 서비스는 SQLite 파일과 오디오 폴더에 기록을 둡니다. 지워지면 다음과 같습니다.

| 저장하는 것 | 지워진 뒤 |
| --- | --- |
| 목소리 기록(우리 목소리 ID ↔ ElevenLabs 목소리 ID) | **ElevenLabs에서 다시 찾습니다**(아래) |
| 만든 문장 오디오 | 링크가 404가 됩니다. 동화를 다시 요청하면 새로 만들고, 그만큼 크레딧이 다시 나갑니다. |
| 동화 작업 기록 | 조회가 404 `JOB_NOT_FOUND`가 됩니다. 백엔드는 그 작업을 실패로 바꾸고, 다시 요청하면 새 작업이 됩니다. |
| 세 문장 이야기 | 다시 요청하면 새로 씁니다. 같은 기록에 다른 이야기가 나올 수 있습니다. |
| 등록 취소로 막아 둔 요청 키 | 사라집니다. 취소한 뒤 늦게 도착한 등록이 통과할 수 있습니다. |

### 목소리 기록을 다시 찾는 방법

이 서비스는 ElevenLabs에 목소리를 만들 때 이름을 `airang-<목소리 ID>`로 붙입니다. 기록이 없어도 이 이름으로 목소리를 다시 찾을 수 있습니다.

- **모르는 목소리 ID가 오면** ElevenLabs의 목소리 목록에서 그 이름을 찾아 기록을 다시 씁니다. 조회(`GET voices/:id`), 동화 읽기(`POST story-jobs`), 삭제(`DELETE voices/:id`) 모두 같습니다.
- **목소리 ID는 가족 ID와 요청 키에서 계산합니다.** 같은 등록 요청이 다시 오면 같은 ID가 나오므로, 이미 만든 목소리를 찾아 쓰고 새로 복제하지 않습니다. 등록 취소(`DELETE voice-registrations/:key`)도 같은 방법으로 목소리를 찾아 지웁니다.
- **ElevenLabs에 물어볼 수 없을 때는 "없음"으로 답하지 않습니다.** 503 `VOICE_LOOKUP_FAILED`로 답합니다. 백엔드는 삭제 요청의 404를 삭제된 것으로 처리하기 때문에(`backend/src/voices/voices.service.ts`), 확인하지 못한 채 404로 답하면 ElevenLabs에 목소리가 남은 채로 앱에는 삭제됐다고 나옵니다.
- 등록할 때도 복제하기 전에 같은 이름의 목소리가 있는지 먼저 봅니다. 앞선 시도가 목소리를 만들었는데 응답만 잃어버린 경우에 두 번째 목소리를 만들지 않습니다.

이 동작은 디스크가 있는 환경에서도 같습니다. 기록이 있으면 ElevenLabs에 묻지 않습니다.

### 복구되지 않는 것

- **만들던 중이던 등록**: ElevenLabs에 목소리가 만들어진 뒤라면 `ready`로 찾아지고, 그 전이라면 404가 되어 백엔드가 `failed`로 바꿉니다. 다시 시도하면 됩니다.
- **삭제에 실패해 막아 둔 목소리**: ElevenLabs가 삭제를 확인하지 못한 목소리는 기록이 지워지면 `ready`로 찾아집니다. 백엔드는 삭제를 요청한 목소리를 쓰지 않고 삭제를 다시 시도하므로, 그때 지워집니다.
- **같은 이름의 목소리가 여럿인 경우**: 처음 것 하나만 기록합니다. 나머지는 ElevenLabs에 남고, 로그에 개수를 남깁니다.
- **공급자를 바꾼 경우**: `VOICE_PROVIDER`가 `mock`이나 `disabled`이면 찾을 곳이 없어 404입니다.
- **Mock 목소리**: Mock은 목록을 프로세스 안에만 둡니다. 재시작하면 찾지 못합니다.

## 환경 변수

`render.yaml`에 적어 둔 값과 Render 대시보드에서 넣는 값입니다. 전체 목록과 기본값은 [README](../README.md)에 있습니다.

| 변수 | 값 | 어디서 |
| --- | --- | --- |
| `NODE_ENV` | `production` | `render.yaml` |
| `VOICE_PROVIDER` | `elevenlabs` | `render.yaml` |
| `STORY_WRITER` | `disabled` | `render.yaml`. `openai`로 바꾸면 `OPENAI_API_KEY`도 넣어야 합니다. |
| `AI_SERVICE_KEY` | Render가 처음 만들 때 생성 | `render.yaml`(`generateValue`). 백엔드의 `AI_API_KEY`와 같은 값이어야 합니다. |
| `ELEVENLABS_API_KEY` | ElevenLabs 키 | 대시보드에서 직접 입력. Git에 올리지 않습니다. |
| `AUDIO_PUBLIC_BASE_URL` | 넣지 않음 | 시작 스크립트가 `RENDER_EXTERNAL_URL` + `/v1`로 채웁니다. 직접 넣으면 그 값을 씁니다. |
| `PORT` | 넣지 않음 | Render의 기본 포트(10000)를 씁니다. |

- `ai/.env`는 이 PC에서 실행할 때만 쓰는 파일입니다. 이미지에 들어가지 않고 Render로 올라가지 않습니다.
- 프로덕션에서는 `VOICE_PROVIDER=mock`과 HTTP 오디오 주소로 시작하지 않습니다.

## 배포 순서

1. Render에서 저장소를 연결해 서비스를 만듭니다. `ai/render.yaml`을 Blueprint로 쓰거나, Web Service를 만들고 같은 값을 넣습니다(Root Directory `ai`, Docker, Free, Singapore, Health Check Path `/v1/health`, Auto-Deploy 끔).
2. `ELEVENLABS_API_KEY`를 입력합니다.
3. 배포가 끝나면 로그에서 아래 줄을 찾습니다. 백엔드에 넣을 주소가 들어 있습니다.

   ```
   audio address https://<서비스>.onrender.com/v1 (from RENDER_EXTERNAL_URL); backend settings: AI_BASE_URL=https://<서비스>.onrender.com/v1/ AI_AUDIO_HOSTS=<서비스>.onrender.com
   ```

4. 백엔드의 Render 환경 변수를 바꿉니다(백엔드 담당).

   | 백엔드 변수 | 값 |
   | --- | --- |
   | `AI_ADAPTER` | `http` |
   | `AI_BASE_URL` | 로그의 `AI_BASE_URL` 값 |
   | `AI_API_KEY` | AI 서비스의 `AI_SERVICE_KEY`와 같은 값 |
   | `AI_AUDIO_HOSTS` | 로그의 `AI_AUDIO_HOSTS` 값 |

5. 확인합니다. `/v1/health`는 키 없이 200, `/v1/status`는 키가 있어야 200이고 `voiceProvider: "elevenlabs"`, `simulated: false`가 나와야 합니다.

이렇게 올리면 [백엔드 연동 문서](backend-integration.md)의 "로컬 HTTP 오디오 주소는 백엔드가 거부합니다"가 풀립니다. 오디오 주소가 HTTPS이고 백엔드가 허용한 호스트가 되기 때문입니다.

## 깨어나는 시간

휴면한 서비스는 다음 요청에서 깨어나고, Render 문서로는 약 1분이 걸립니다. 백엔드는 AI 서비스를 5초 기다리고 두 번 더 시도합니다(`backend/src/ai/http-ai.adapter.ts`). 그래서 **쉬고 있던 뒤의 첫 요청은 실패합니다.**

- 백엔드는 목소리 조회가 실패하면 이유와 관계없이 그 목소리를 `failed`로 바꿉니다. AI 서비스가 깨어난 뒤 앱에서 다시 시도하면, 같은 요청이므로 같은 목소리를 찾아 `ready`가 됩니다. 새로 복제하지 않습니다.
- 동화 작업은 실패로 끝나고, 다시 요청하면 됩니다.
- 시연 전에는 두 서버의 상태 확인 주소를 한 번씩 열어 미리 깨워 둡니다. 깨어난 뒤 15분 안에 요청이 이어지면 다시 쉬지 않습니다.
- 근본적으로 풀려면 백엔드가 더 오래 기다리거나, 잠시 닿지 않은 것과 목소리가 없는 것을 구분해야 합니다. 백엔드 쪽 변경이라 팀에서 정할 일입니다.

## 로컬 Docker 확인

2026-11-18, Windows 11, Docker 29.7.2. 메모리 512MB, CPU 0.1로 제한했습니다(백엔드 문서의 Render Free 수치).

프로덕션 설정으로 시작(`NODE_ENV=production`, `PORT=10000`, `RENDER_EXTERNAL_URL` 지정):

- 약 6초 뒤 `/v1/health`가 200으로 답했습니다. 대기 중 메모리는 38MiB입니다.
- 오디오 주소가 `RENDER_EXTERNAL_URL`에서 채워졌고 로그에 백엔드 설정 줄이 나왔습니다.
- `/v1/status`는 키 없이 401, 키가 있으면 `voiceProvider: "elevenlabs"`, `simulated: false`입니다.
- `node` 사용자로 실행되고, 이미지에 `.env`와 소스가 없습니다.

디스크가 지워진 상황(컨테이너를 지우고 새로 만들기를 아홉 번, 가짜 ElevenLabs 서버는 그대로 둠): **21개 항목 모두 통과**

| 지운 뒤 처음 한 일 | 결과 |
| --- | --- |
| 목소리 조회 | `ready`. ElevenLabs의 목소리는 그대로 1개 |
| 이전 작업 조회, 이전 오디오 링크 | 404 |
| 동화 생성(목소리 조회 없이 바로) | 네 문장 모두 완성. 같은 문장의 글자 수가 한 번 더 올라감 |
| 같은 등록 요청 | 같은 목소리 ID로 `ready`. 두 번째 목소리를 만들지 않음 |
| 목소리 삭제 | 200 `deleted`. ElevenLabs에 남은 목소리 0개 |
| 등록 취소 | 200. ElevenLabs에 남은 목소리 0개 |
| 목소리 삭제(ElevenLabs가 거절하는 동안) | 503 `VOICE_LOOKUP_FAILED`. 목소리는 그대로 남고, 다시 요청하면 삭제됨 |

- 110초(10.1MB) 샘플을 등록한 뒤 메모리는 144MiB였고 컨테이너는 죽지 않았습니다.
- 이 확인은 개발 모드(`NODE_ENV=development`)로 실행했습니다. 프로덕션 모드는 ElevenLabs 주소가 HTTPS여야 해서 가짜 서버를 쓸 수 없습니다.

## 실제 ElevenLabs 확인

2026-11-18, Starter 요금제 계정. 이 PC에서 서비스를 빈 DB로 네 번 띄우며 목소리 하나를 만들고, 찾고, 지웠습니다. **9개 항목 모두 통과했습니다.** 문장은 읽지 않았고 계정의 사용량은 그대로였습니다(249 → 249). 끝난 뒤 남은 목소리는 없습니다.

| 한 일 | 결과 |
| --- | --- |
| 등록 | 2.9초 뒤 `ready`(목록 조회와 복제 포함). 첫 응답이 `ready`였습니다. |
| ElevenLabs 목록 확인 | 우리가 붙인 이름 `airang-<목소리 ID>` 그대로 1개, 분류는 `cloned` |
| 빈 DB로 다시 띄워 조회 | `ready`. 목록 조회를 포함해 0.3초. 그다음 조회는 기록에서 바로 답함 |
| 빈 DB로 다시 띄워 같은 등록 요청 | 같은 목소리 ID로 `ready`(0.3초). ElevenLabs의 목소리는 그대로 1개 |
| 빈 DB로 다시 띄워 삭제 | 200 `deleted`(2.0초). 목록에서 사라지고 목소리 자리가 돌아옴 |
| 아무도 모르는 목소리 조회 | 404 `VOICE_NOT_FOUND`(0.2초) |

- 복제만 하고 읽지 않으면 사용량이 올라가지 않았습니다. 목소리 자리만 쓰입니다.
- 목록 응답의 형태도 확인했습니다. `voices[].voice_id`와 `name`이 있고, 기본 목소리 21개가 한 번에 왔습니다(약 100KB, 0.2~0.4초).
- 한 번 실행한 결과입니다.

## 확인하지 못한 것

- **Render에서의 실제 배포.** Render에서 이미지가 빌드되는지, `RENDER_EXTERNAL_URL`과 `PORT`가 문서대로 들어오는지, `generateValue`로 만든 키가 설정 검사를 통과하는지, `rootDir`과 Dockerfile 경로가 이 설정대로 맞는지, 깨어나는 데 실제로 얼마나 걸리는지는 올려 봐야 압니다.
- **기록이 지워진 뒤 실제 목소리로 동화를 읽는 것.** 실제 서비스로는 조회 · 재등록 · 삭제까지 확인했습니다. 다시 찾은 목소리로 읽는 것은 가짜 서버로만 확인했습니다.
- **목소리가 많을 때의 목록.** 22개일 때 한 번에 왔습니다. 수가 많아지면 나눠서 오는지는 보지 못했습니다.
- **실제 무료 서버의 CPU에서 걸리는 시간.** 등록마다 목록 조회가 한 번 더 들어갑니다(실제 서비스에서 약 0.3초). 이 PC에서는 등록이 2.9초로 `VOICE_REGISTER_WAIT_MS`(3초)에 가까웠습니다. 넘으면 `pending`으로 먼저 답합니다.
- **HTTPS 구간과 Android 앱.** 휴대폰에서 배포 주소의 오디오를 재생하는 것은 보지 못했습니다.
- **인스턴스가 둘 이상일 때.** 무료 서버는 하나만 뜹니다. 여럿이 같은 등록을 동시에 받으면 목소리가 두 개 만들어질 수 있습니다.

## 팀과 정할 것

- **AI 서비스를 누구의 Render 계정에 만들지.** ElevenLabs · OpenAI 키는 워크스페이스에 접근하는 사람이 볼 수 있고, 무료 실행 시간(워크스페이스당 월 750시간)을 백엔드와 나눠 쓰게 됩니다.
- **깨어나는 동안의 실패를 어떻게 다룰지**(백엔드): 위 "깨어나는 시간" 참고.
- **오디오를 다시 만드는 비용.** 휴면할 때마다 캐시가 사라집니다. 같은 동화를 다시 들으면 크레딧이 다시 나갑니다(네 문장에 약 17). 줄이려면 오디오를 외부 저장소에 두어야 합니다.
