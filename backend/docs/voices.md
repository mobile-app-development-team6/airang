# BE-16 목소리 등록·삭제: 로컬 구현과 실제 AI 의존성

이 문서를 처음 쓸 때는 실제 AI 제공자와의 연동이 검증되지 않았습니다. 2026-11-22 현재 배포 서버는 `AI_ADAPTER=http`로 AIRANG AI 서비스(ElevenLabs)에 연결돼 있고, 두 서버의 연동 확인 결과는 [AI 서비스 문서](../../ai/docs/deployment.md)에 있습니다. 아래 DB·권한·전달·상태·보상 처리는 로컬 Mock/HTTP 계약 fixture로 검증한 내용입니다. Mock ready는 모델 학습 완료나 실제 복제 음성이 아닙니다.

| Method | `/api/v1` 경로 | 동작 |
| --- | --- | --- |
| POST | `/families/:familyId/voices` | `{sampleMediaId,consent:true,shareWithFamily:true,idempotencyKey}` 등록 작업, 202 |
| GET | `/families/:familyId/voices` | 가족의 현재 상태 목록(삭제 완료 제외) |
| GET | `/voices/:id` | 상태 조회·upstream pending/ready 갱신 |
| POST | `/voices/:id/retry` | 본인 failed 등록의 재시도, 202 |
| DELETE | `/voices/:id` | 본인 또는 현재 가족 owner의 삭제. 항상 200과 현재 상태. `deleted`가 아니면 사용은 철회됐고 외부 삭제가 남은 것 |

등록은 가족 membership과 **본인이 업로드한 ready voice 목적 WAV**를 검증합니다. 두 동의 값은 서버에서 true를 요구하고 동의 시각을 저장합니다. 이는 사용자의 진술·업로드 소유권 검증이며 실제 발화자의 생체 신원을 확인하는 기능은 아닙니다. raw enrollment 샘플은 uploader만 조회할 수 있고 가족 owner도 다른 사람의 샘플은 다운로드할 수 없습니다. 가족 낭독 목적 recording과 구분합니다.

Backend는 60~120초의 실제 private WAV를 읽어 sampleBase64/sampleContentType과 안정적인 서버 요청 ID를 AI HTTP 계약에 전달합니다. 비공개 샘플을 공개 URL로 바꾸지 않습니다. 등록·재시도는 각각 IP당 route 기준 60초10회로 제한합니다. 202는 DB에 저장된 작업의 접수 상태이며 state/errorCode를 확인해야 합니다. 응답에 adapterMode와 simulated를 명시하며 외부 voice ID·샘플 경로/ID는 노출하지 않습니다. 조회 중 AI가 시간 초과/503 등으로 상태를 확인할 수 없으면 503 `VOICE_LOOKUP_FAILED`를 반환하고 저장된 목소리 상태는 유지합니다. 확인된 404만 `failed`로 반영합니다. AI가 확정한 `SAMPLE_TOO_SHORT`, `SAMPLE_NOT_SPEECH`, `QUOTA_EXCEEDED` 등 안전한 실패 코드는 앱 안내에 전달합니다.

state: registering/pending/ready/failed/deletion_pending/deletion_failed/deleted. 같은 사용자·가족·키/내용은 하나만 만들며 다른 내용이나 철회된 키 재사용은 409입니다. 다른 내용이면 `IDEMPOTENCY_CONFLICT`, 그 키로 등록했던 목소리가 삭제·철회됐으면 `ALREADY_DELETED`입니다(새 녹음과 새 키로 등록). 가족별 본인의 미삭제 profile은 하나만 유지합니다. register/refresh/delete는 operation token·삭제 lease를 사용하고 HTTP 호출 중 긴 DB 트랜잭션을 유지하지 않습니다. 샘플 삭제 또는 가족 멤버 제거 trigger는 즉시 revoked_at/generation을 갱신해 재사용을 차단하고 deletion_pending을 남깁니다. 제거된 사람도 본인 profile 상태 확인과 privacy 삭제는 할 수 있습니다.

외부 ID를 알면 DELETE voices/:id를 사용하고 등록 응답을 잃었으면 DELETE voice-registrations/:requestKey로 취소합니다. 제공자는 취소 후 늦은 등록을 금지하고 산출물을 제거해야 합니다. Backend는 실제 삭제 확인 후에만 deleted로 기록하고 실패 시 errorCode와 deletion_failed를 남깁니다. 실제 HTTP profile을 Mock 모드로 전환해 가짜 삭제 성공을 반환하지 않습니다. Mock profile은 외부 산출물이 없는 시뮬레이션으로 구분합니다.

목소리가 `deleted`로 확정되면 등록에 쓴 원본 녹음(`sample_media_id`)도 같은 트랜잭션에서 `deleting`으로 바꾸고 파일을 지웁니다. 녹음은 그 목소리를 만드는 데만 쓰이고, 앱은 등록 뒤 미디어 ID를 보관하지 않아 사용자가 따로 지울 방법이 없기 때문입니다. 삭제되지 않은 다른 프로필이 같은 녹음을 쓰고 있으면 남깁니다. 파일 삭제에 실패해도 목소리는 `deleted`로 남고 녹음은 읽을 수 없는 `deleting` 상태로 유지되며, hosted cleanup과 `npm run cleanup:media`가 다시 지웁니다. 따라서 삭제한 목소리의 녹음으로는 다시 등록할 수 없고(403 `OWN_VOICE_SAMPLE_REQUIRED`) 새 녹음을 올려야 합니다.

등록 요청을 처리하던 서버가 재시작되면 응답을 적용할 주체가 사라져 `registering`에 멈춥니다. `GET /voices/:id`는 120초 넘게 `registering`인 등록을 `failed`/`TIMEOUT`으로 바꿉니다. 그 뒤 `POST /voices/:id/retry`로 같은 외부 요청 키를 다시 보낼 수 있습니다. 아직 실행 중이던 호출의 늦은 응답은 등록 token이 같으면 그대로 반영됩니다.

AI 서비스가 녹음을 쓸 수 없다고 확정한 `SAMPLE_TOO_SHORT`(60초 미만)와 `SAMPLE_NOT_SPEECH`(말소리가 없는 녹음)는 같은 녹음으로 다시 보내도 결과가 같습니다. 이 두 코드로 실패한 등록의 재시도는 409 `VOICE_RETRY_NOT_ALLOWED`이며, 삭제한 뒤 새 녹음으로 등록해야 합니다.

`npm run cleanup:voices`는 DB에 남은 삭제 작업을 최대20개 재시도합니다. attempted/deleted/remaining을 출력하고 미완료가 남으면 종료코드2입니다. 이 CLI는 신뢰된 서버/로컬 운영 경로이며 일반 사용자용 전역 endpoint가 아닙니다. 자동 배포·worker 인프라·주기 스케줄은 구성하지 않았습니다. 장시간 HTTP 작업의 강제 종료 후 stale 삭제 lease는 60초 뒤 다시 처리할 수 있습니다.

AI_ADAPTER는 기본 disabled(명시적 실패), 개발/테스트의 명시적 mock, 실제 계약의 http를 지원합니다. 운영 Mock은 거부하며 HTTP 실패를 Mock으로 바꾸지 않습니다. 비운영 loopback HTTP만 AI_ALLOW_LOCAL_HTTP=true로 허용합니다. 실제 제공자의 샘플 Base64·요청 취소·삭제 산출물 범위·signed audio 정책을 합의하고 실검증해야 합니다. 외부 모델 구현은 AI 팀의 범위입니다.

`VoiceProfiles1794481000000`은 상태·동의·lease·unique/FK 및 샘플/멤버 철회 trigger를 추가합니다. Node24.22.3·PostgreSQL17에서 전체 Jest HTTP61(목소리6 추가), AI 계약26, 11개 migration up/down/up 통합, health E2E, typecheck/build/lint 통과. 실제 private WAV의 byte 전달·명시적 동의·타인 샘플 거부·동시 등록·대기/준비·timeout/재시도·삭제 실패/worker 재시도·샘플/멤버 철회·등록 도중 취소/늦은 복원 방지를 검증했습니다. 장애 주입은 명시적 Mock adapter이며 실제 AI 성공으로 간주하지 않습니다.
