# 백엔드 전체 연동 확인 (AI-06)

백엔드(NestJS + PostgreSQL)와 AI 서비스를 실제로 띄우고, **백엔드의 공개 API만으로** 회원 가입부터 동화 생성까지 이어 본 결과입니다. 그 전까지는 백엔드의 `HttpAiAdapter` 코드만 불러와 확인했습니다.

**음성 공급자는 Mock입니다.** 오디오는 사람 목소리가 아니라 신호음이므로, 여기서 확인한 것은 두 서버가 주고받는 요청 · 응답 · 상태이지 음질이 아닙니다.

## 결과

2026-11-13, Windows 11, Node 24.18.0, PostgreSQL 17.11(Docker), 백엔드 `d023109`.

| 상황 | 결과 |
| --- | --- |
| `https` — 오디오 주소가 백엔드가 허용한 HTTPS 호스트 | 목소리 등록부터 동화 완성, 재생, 목소리 삭제, 계정 삭제까지 **모두 통과** |
| `restart` — 동화를 만드는 도중 AI 서비스 재시작 | 끝난 문장은 유지, 끊긴 문장만 실패 → 백엔드 재시도로 **완성** |
| `local` — 오디오 주소가 로컬 HTTP(두 `.env.example`의 기본값) | 목소리 등록까지는 통과, **동화 생성은 백엔드가 거부** (`INVALID_RESPONSE`) |

`npm run integration:backend`가 세 상황을 차례로 실행하고 46개 항목을 확인합니다. 다섯 번 실행해 모두 46개가 통과했습니다.

### 확인된 것

- 백엔드가 보낸 실제 WAV(5초, Android 앱의 최소 길이)로 AI 서비스가 목소리를 등록하고, 백엔드가 `pending` → `ready`를 다시 조회해 반영합니다.
- 백엔드가 동화 문장과 목소리 ID를 보내면 AI 서비스가 문장별 오디오를 만들고, 백엔드가 `queued 0/4 → partial 3/4 → completed 4/4`로 따라갑니다. 앞 문장은 나머지가 끝나기 전에 링크가 나옵니다.
- 백엔드가 돌려준 링크 4개가 모두 AI 서비스에서 WAV로 받아집니다(서비스 키 없이, URL 서명만으로).
- 같은 동화를 다시 요청하면 백엔드가 기존 작업을 돌려주고 AI 서비스를 다시 부르지 않습니다.
- 목소리를 삭제하면 백엔드 작업이 `invalidated`(`VOICE_REVOKED`)가 되고, AI 서비스에서 그 오디오 링크는 404가 됩니다.
- AI 서비스가 도중에 재시작되면 끊긴 문장은 `INTERRUPTED`로 실패합니다. 백엔드의 `POST /story-jobs/:id/retry`가 그 문장 하나만 다시 보내고(AI 로그 `1 sentences, 1 generated`), 재시작 전에 만든 문장의 링크도 그대로 재생됩니다.
- 실행이 끝나면 계정을 삭제합니다. 실행 뒤 DB의 사용자 · 가족 · 목소리 · 작업 행은 0개였습니다.

## 찾은 문제와 조치

### 1. 로컬 HTTP 오디오 주소는 백엔드가 거부합니다 (미해결, 결정 필요)

백엔드 어댑터는 문장의 오디오 주소가 **HTTPS · `AI_AUDIO_HOSTS`에 있는 호스트 · 443 포트**일 때만 받습니다. `AI_ALLOW_LOCAL_HTTP=true`는 AI 서비스를 호출하는 주소에만 적용되고 오디오 주소에는 적용되지 않습니다.

두 서버를 `.env.example`대로 로컬에서 띄우면:

- 목소리 등록 · 삭제는 됩니다.
- 동화 생성은 백엔드 작업이 `failed` / `INVALID_RESPONSE`가 됩니다. **AI 서비스는 문장 4개를 다 만든 뒤에 거부당합니다**(로그 `4 sentences, 4 generated`). 실제 공급자를 붙이면 요금이 나간 뒤 실패하는 셈입니다. 만든 오디오는 캐시에 남으므로 주소를 고친 뒤 다시 요청하면 새로 만들지는 않습니다.

이번에 한 것: AI 서비스가 시작할 때 주소가 HTTPS가 아니면 경고를 남기게 했습니다.

```
WARN [Bootstrap] AUDIO_PUBLIC_BASE_URL is not https: the backend will refuse story audio links (INVALID_RESPONSE). See docs/backend-integration.md
```

해결은 팀 결정이 필요합니다. 어느 쪽이든 **오디오 주소는 휴대폰에서 직접 닿아야 합니다**(백엔드가 대신 받아 주지 않습니다).

| 방법 | 바꿀 곳 | 비고 |
| --- | --- | --- |
| AI 서비스를 HTTPS 주소로 배포 | AI `AUDIO_PUBLIC_BASE_URL=https://<호스트>/v1`, 백엔드 `AI_AUDIO_HOSTS=<호스트>` | 코드 변경 없음. 이번 `https` 상황이 이 구성입니다. |
| 로컬 서버를 터널(예: cloudflared, ngrok)로 HTTPS에 연결 | 위와 같은 설정에 터널 주소 | 코드 변경 없음. AI 서비스가 인터넷에 노출되므로 시연 때만 켭니다. |
| 백엔드가 개발 환경에서 HTTP 오디오 주소를 허용 | 백엔드 어댑터 | 에뮬레이터와 같은 PC에서만 의미가 있습니다. 실제 휴대폰은 `localhost`에 닿지 못하고, Android는 기본적으로 HTTP 재생을 막습니다. |

`https` 상황은 실제로 존재하지 않는 호스트 이름(`audio.airang.test`)을 씁니다. 백엔드는 주소의 모양만 검사하므로 통과하고, 스크립트는 같은 경로와 서명을 AI 서비스의 실제 주소로 요청해 파일을 받습니다. 즉 **HTTPS 구간 자체(인증서, 프록시)는 확인하지 않았습니다.**

### 2. 목소리 샘플 최소 길이가 서로 달랐습니다 (조치함)

| | 받는 길이 |
| --- | --- |
| Android 앱 녹음 | 5~60초 |
| 백엔드 업로드 | 1~120초 |
| AI 서비스 (이전 기본값) | 30~120초 |

앱이 녹음한 5~29초 샘플은 백엔드를 통과한 뒤 AI 서비스에서 거부되어 목소리가 `failed`가 됐습니다. **AI 서비스의 기본 최소 길이를 30초에서 5초로 낮췄습니다**(`VOICE_SAMPLE_MIN_SECONDS`). 5초 샘플로 등록부터 동화 완성까지 되는 것을 확인했습니다.

- 실제 공급자가 짧은 샘플로 쓸 만한 목소리를 만드는지는 모릅니다. 실제 공급자를 붙인 뒤 품질을 보고 앱의 최소 길이를 함께 올릴지 정해야 합니다.
- AI 서비스가 샘플을 거부하면(예: 2초) 백엔드는 이유를 구분하지 않고 `errorCode: INVALID_REQUEST`로 보여 줍니다. AI 서비스의 응답은 400 `SAMPLE_TOO_SHORT`입니다. 앱에서 "너무 짧아요"를 안내하려면 백엔드가 이 코드를 전달해야 합니다.

### 3. 백엔드의 `partial`은 진행 중에도 나옵니다 (알림)

백엔드 작업의 `state: "partial"`은 "끝났고 일부 실패"가 아니라 **"일부 문장이 준비됨"**입니다. 나머지 문장이 아직 `pending`이어도 `partial`이 됩니다(`queued 0/4 → partial 3/4 → completed 4/4`).

- 두 서버 사이에는 문제가 없습니다. 백엔드는 `pending` 문장이 남아 있는 동안 AI 서비스를 계속 조회합니다.
- 앱은 작업 `state`만 보고 멈추면 안 되고, **`pending` 문장이 없을 때까지** 조회해야 합니다. 처음에 이 확인 스크립트도 `partial`에서 멈췄다가 마지막 문장을 놓쳤습니다.
- AI 서비스의 `partial`(끝났고 일부 실패)과 뜻이 다릅니다. 백엔드는 AI 서비스의 작업 상태가 아니라 문장별 상태로 계산하므로 충돌하지 않습니다.

### 4. Mock 공급자가 너무 빨라 진행 상태를 볼 수 없었습니다 (조치함)

Mock은 즉시 답해서 백엔드가 첫 응답부터 `completed`를 받았고, 백엔드의 재조회 경로가 실행되지 않았습니다. `MOCK_SYNTHESIS_DELAY_MS`(기본 0)를 추가해 문장마다 시간을 들이게 할 수 있습니다. 앱에서 진행 화면을 볼 때도 쓸 수 있습니다.

## 실행 방법

PostgreSQL과 백엔드 준비(처음 한 번). 명령과 비밀번호는 [백엔드 문서](../../backend/docs/database.md)의 로컬 테스트용 값입니다.

```bash
docker run --name airang-backend-test-db -e POSTGRES_USER=airang -e POSTGRES_PASSWORD=local-test-only -e POSTGRES_DB=airang_test -p 127.0.0.1:55432:5432 -d postgres:17
```

```bash
cd backend
npm ci
export DATABASE_URL='postgresql://airang:local-test-only@127.0.0.1:55432/airang_test'
npm run migration:run
npm run seed
```

실행(`ai/`에서):

```bash
npm run integration:backend
```

- AI 서비스를 빌드한 뒤 두 서버를 직접 띄우고 내립니다. 백엔드는 `backend/dist/main.js`를 실행하므로 백엔드 코드를 바꿨으면 `backend/`에서 `npm run build`를 다시 해야 합니다.
- 한 상황만: `node scripts/backend-integration.mjs https` (`restart`, `local`). 응답 본문까지 보려면 `--verbose`.
- 포트는 AI 4877, 백엔드 3987입니다. `AI_PORT`, `BACKEND_PORT`, `DATABASE_URL`, `BACKEND_DIR`로 바꿀 수 있습니다.
- 서비스 키와 계정 비밀번호는 실행마다 새로 만들고 출력하지 않습니다.
- 남기는 것이 없습니다. 계정을 삭제하고, AI 서비스의 임시 DB · 오디오 폴더와 백엔드의 임시 미디어 폴더를 지웁니다. 하나라도 실패하면 종료 코드가 1입니다.
- 백엔드 코드와 설정 파일은 건드리지 않습니다. 환경 변수로만 설정을 넘깁니다.

## 확인하지 못한 것

- **실제 음성 공급자.** 음질, 실제 지연, 요금.
- **Android 앱.** 앱에서 링크를 재생하는 것, 문장 하이라이트.
- **HTTPS 구간.** 위 1번에 적은 대로 주소의 모양만 통과시켰습니다.
- **배포 환경.** 두 서버 모두 이 PC의 개발 모드로 실행했습니다.
- **여러 사람의 목소리.** 한 사람의 목소리를 세 배역 모두에 배정했습니다.
- **공급자 오류로 인한 부분 실패.** 실패는 재시작으로만 만들었습니다. 공급자가 일부 문장에서 오류를 내는 경우는 AI 서비스의 단위 테스트에만 있습니다.
- **세 문장 이야기.** 백엔드에 호출하는 쪽이 없어 대상이 아닙니다.
