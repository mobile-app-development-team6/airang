# ElevenLabs 음성 공급자 (AI-10)

`VOICE_PROVIDER=elevenlabs`로 두면 가족의 목소리 샘플을 ElevenLabs에 보내 목소리를 만들고, 그 목소리로 동화 문장을 읽습니다. 구현은 `src/provider/elevenlabs-voice-provider.ts` 하나이고, 나머지 코드(목소리 등록, 문장 캐시, 동화 작업)는 Mock일 때와 같습니다.

> **실제 ElevenLabs 서비스로는 아직 한 번도 호출하지 않았습니다.** 지금까지는 ElevenLabs 문서의 요청 · 응답 형태를 흉내 낸 가짜 서버로만 확인했습니다. 아래 "확인된 것과 확인하지 못한 것"을 먼저 봐 주세요.

## 켜는 방법

`ai/.env`에 넣습니다. 이 파일은 Git에 포함되지 않습니다. 키는 채팅 · 이슈 · PR · 로그에 적지 않습니다.

```
VOICE_PROVIDER=elevenlabs
ELEVENLABS_API_KEY=<ElevenLabs 콘솔에서 만든 키>
```

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `ELEVENLABS_API_KEY` | 없음 | `VOICE_PROVIDER=elevenlabs`일 때 필수. 공백 없는 ASCII 16~256자. 없으면 서버가 뜨지 않습니다. |
| `ELEVENLABS_MODEL` | `eleven_multilingual_v2` | 문장을 읽는 모델. 한국어를 지원하는 모델이어야 합니다. 바꾸면 캐시된 오디오를 다시 만듭니다. |
| `ELEVENLABS_BASE_URL` | `https://api.elevenlabs.io` | 지역별 주소를 쓸 때만 바꿉니다. https만 받습니다(이 PC의 가짜 서버는 예외). |
| `ELEVENLABS_TIMEOUT_MS` | `30000` | 요청 하나의 제한 시간. 1000~120000 |

- 다른 공급자를 고른 동안에는 `ELEVENLABS_*` 값을 읽지 않습니다.
- 키의 권한을 제한했다면 목소리 만들기 · 삭제와 음성 합성 권한이 있어야 하고, 확인 스크립트의 사용량 조회에는 사용자 정보 읽기 권한이 더 있어야 합니다. 권한 이름은 확인하지 못했으니 콘솔에서 봐 주세요.
- `GET /v1/status`가 `"voiceProvider":"elevenlabs","simulated":false`로 답합니다.

## 무엇을 보내고 받는가

| 동작 | ElevenLabs 요청 | 보내는 것 | 받는 것 |
| --- | --- | --- | --- |
| 목소리 만들기 | `POST /v1/voices/add` (multipart) | `name`=`airang-<voiceId>`, `files`=샘플 WAV | `voice_id` |
| 문장 읽기 | `POST /v1/text-to-speech/{voice_id}?output_format=pcm_24000` | `text`, `model_id`, 속도가 1이 아니면 `voice_settings.speed` | 24kHz 16비트 모노 샘플 |
| 목소리 삭제 | `DELETE /v1/voices/{voice_id}` | | |

- **ElevenLabs로 나가는 개인 정보는 목소리 샘플과 읽을 문장뿐입니다.** 가족 ID, 아이 이름, 샘플의 미디어 ID는 보내지 않습니다. 목소리 이름은 우리가 만든 무작위 ID입니다. 샘플은 요청하는 동안 메모리에만 있고 AI 서비스의 디스크에는 저장하지 않습니다.
- 받은 샘플에 WAV 헤더를 붙여 저장하므로 문장 길이(`durationMs`)가 정확합니다. 44.1kHz는 상위 요금제만 쓸 수 있어 모든 요금제에서 되는 24kHz로 고정했습니다.
- 속도는 0.7~1.2만 받습니다(기존 `SPEED_MIN` · `SPEED_MAX`).
- 이미 없는 목소리를 삭제하면 삭제된 것으로 봅니다. 그 밖의 실패에서는 삭제됐다고 답하지 않습니다(`503 VOICE_DELETE_FAILED`, 다시 요청하면 다시 시도).
- 목소리를 만든 답에 `requires_verification: true`가 오면 그 목소리를 지우고 실패로 처리합니다. 우리가 통과시킬 수 없는 확인 절차입니다.
- 어댑터는 재시도하지 않습니다. 문장 읽기의 재시도(3번)와 동시 호출 제한(`TTS_CONCURRENCY`)은 기존 코드가 합니다.

## 오류

ElevenLabs의 HTTP 상태와 `detail.status`를 우리 코드로 바꿉니다. 응답 본문의 글과 키는 오류 · 로그에 남기지 않고, 로그에는 `elevenlabs synthesize failed: http 401 quota_exceeded -> QUOTA_EXCEEDED`처럼 상태와 식별자만 남깁니다.

| ElevenLabs | 우리 코드 | 다시 시도 |
| --- | --- | --- |
| `quota_exceeded`, `voice_limit_reached` | `QUOTA_EXCEEDED` (새 코드) | 아니요 |
| 404, `voice_not_found`, `voice_does_not_exist` | `VOICE_NOT_FOUND` | 아니요 |
| 401, 403 | `AUTH_FAILED` | 아니요 |
| 408, 시간 초과 | `TIMEOUT` | 예 |
| 429 | `RATE_LIMITED` | 예 |
| 5xx, 연결 실패, 오디오가 잘려서 옴 | `UNAVAILABLE` | 예 |
| 그 밖의 4xx — 목소리 만들기 | `INVALID_SAMPLE` | 아니요 |
| 그 밖의 4xx — 문장 읽기 | `INVALID_TEXT` | 아니요 |

`QUOTA_EXCEEDED`는 크레딧이나 목소리 자리가 다 찼다는 뜻입니다. 백엔드는 `[A-Z0-9_]` 형태의 코드를 그대로 받으므로 백엔드 수정은 필요 없지만, 앱에서 따로 안내하려면 맞춰야 합니다.

## 요금과 한도

- **문장 읽기는 글자 수만큼 크레딧을 씁니다.** 동화 12편 전체가 9,071자입니다([story-parser.md](story-parser.md)). 같은 문장 · 목소리 · 속도는 캐시에서 주므로 두 번째부터는 쓰지 않습니다. 배역을 다른 가족으로 바꾸면 그 문장은 새로 만듭니다.
- **목소리 하나가 계정의 목소리 자리 하나를 씁니다.** 가족 한 사람이 한 자리이고, 자리 수는 요금제마다 다릅니다. 다 차면 등록이 `QUOTA_EXCEEDED`로 실패합니다. 시연 계정의 자리 수를 먼저 확인해야 합니다.
- 목소리 복제를 쓸 수 있는지는 요금제에 달려 있습니다. 확인 스크립트의 1단계가 계정의 `can_use_instant_voice_cloning`을 보여 줍니다.
- 동시 요청 수도 요금제마다 다릅니다. 넘으면 429가 오고 기존 재시도가 처리하지만, `TTS_CONCURRENCY`(기본 3)를 요금제에 맞추는 편이 낫습니다.

## 실제 키로 확인하기

```bash
npm run integration:elevenlabs
```

무료입니다. 키가 받아들여지는지, 요금제 · 남은 글자 수 · 목소리 자리, 없는 목소리에 ElevenLabs가 실제로 어떤 상태와 식별자로 답하는지를 봅니다.

```bash
npm run integration:elevenlabs -- --spend
```

크레딧을 씁니다. 목소리를 만들고, 한국어 문장 4개(내레이션, 외침, 소리말, 느린 속도)를 읽고, 목소리를 지웁니다.

- 쓰는 양은 약 160자입니다(문장 81자 + 샘플 78자). 시작 전에 계획을 보여 주고, `--max-characters`(기본 400)나 남은 글자 수를 넘으면 멈춥니다.
- 샘플: `--sample 내녹음.wav`(5~60초 PCM WAV)를 주면 그 녹음을 복제합니다. 없으면 계정의 기본 목소리가 읽은 샘플을 복제하고, 그만큼 글자를 더 씁니다. **사람의 녹음을 쓸 때는 그 사람의 동의가 있어야 합니다.**
- 만든 오디오는 `ai/.data/elevenlabs-check/<시각>/`에 남습니다(Git 제외). **음질은 사람이 들어야 판단할 수 있습니다.**
- 실패해도 만든 목소리는 지우고, 끝에 목소리 자리가 그대로인지 확인합니다.
- 키는 출력하지 않습니다.

## 확인된 것과 확인하지 못한 것

2026-11-15, Windows 11, Node 24.18.0. **키가 없어 실제 서비스 호출은 0번입니다.**

확인된 것 (가짜 서버):

- 어댑터가 보내는 주소 · 헤더 · 본문이 ElevenLabs 문서와 같습니다(`src/provider/elevenlabs-voice-provider.spec.ts`, 65개).
- 앱의 경로를 통해 목소리 등록 → 동화 문장 → WAV 재생 → 삭제가 되고, 바쁠 때 재시도, 크레딧 소진 시 즉시 중단, 삭제 실패 시 삭제됐다고 답하지 않는 것(`test/elevenlabs.e2e-spec.ts`, 9개).
- 어댑터와 설정 검증을 17곳 일부러 틀리게 바꿨을 때 16곳에서 테스트가 실패했습니다. 나머지 1곳은 바꿔도 동작이 같았습니다.
- 확인 스크립트는 임시 가짜 서버를 상대로 끝까지 실행했습니다(13개 항목).

확인하지 못한 것 (실제 키 필요):

- **오류 응답의 형태.** `detail.status`와 그 값(`quota_exceeded`, `voice_not_found` 등)은 문서의 오류 페이지를 읽지 못해 **기억에 의존했습니다.** 틀리면 `QUOTA_EXCEEDED`가 `AUTH_FAILED`로, 이미 없는 목소리의 삭제가 실패로 나올 수 있습니다. 확인 스크립트의 2단계가 실제 값을 보여 줍니다.
- **`pcm_24000`이 16비트 리틀엔디언 모노인지.** 문서에 적혀 있지 않습니다. 다르면 소리가 깨지거나 길이가 틀립니다. 확인 스크립트가 글자 수 대비 길이로 걸러 냅니다.
- **음질.** 한국어 발음, 목소리가 닮았는지, "영차, 영차" 같은 소리말.
- **5초 샘플로 쓸 만한 목소리가 되는지.** 앱의 최소 녹음 길이입니다.
- **걸리는 시간.** 목소리 만들기가 `VOICE_REGISTER_WAIT_MS`(3초) 안에 끝나는지, 문장 하나가 몇 초인지.
- **요금제.** 목소리 복제 가능 여부, 목소리 자리 수, 동시 요청 수.
- 모델 선택. 기본값은 API의 기본 모델입니다. 더 싸거나 새 모델이 한국어를 어떻게 읽는지는 비교하지 않았습니다.

## 팀과 정할 것

- **요금제와 계정**: 누구의 계정을 시연에 쓰는지, 목소리 자리가 몇 개인지.
- **샘플이 외부로 나갑니다**: 앱의 목소리 동의 화면에 "ElevenLabs로 전송"이 들어 있는지(Android · 기획).
- **`QUOTA_EXCEEDED` 안내**: 앱에서 "지금은 만들 수 없어요"로 보여 줄지(백엔드 · Android).
- 계정 탈퇴와 목소리 삭제는 ElevenLabs의 목소리까지 지웁니다. 삭제에 실패한 목소리는 `deleting` 상태로 남고 다시 요청해야 합니다.
