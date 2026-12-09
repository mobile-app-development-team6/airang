# 동화 생성 작업 (BE-17)

인증된 가족 구성원만 생성·조회·재시도할 수 있습니다. 서버에 저장된 공개 동화 문장, 가족 캐스팅, 명시적으로 동의한 ready 목소리를 사용합니다. 클라이언트의 문장·외부 voice ID는 받지 않습니다.

| API | 동작 |
| --- | --- |
| POST `/api/v1/families/:familyId/stories/:storyId/jobs` | `{idempotencyKey: UUID}`로 생성 또는 캐시 재사용, 202 |
| GET `/api/v1/story-jobs/:id` | 저장 상태와 문장별 결과, 진행 중인 외부 작업 조회 |
| POST `/api/v1/story-jobs/:id/retry` | 새 UUID로 제한된 명시적 재시도, 202 |

가족·동화 본문/순서·캐스팅의 실제 목소리 ID와 generation·adapter·모델 버전으로 캐시 키를 생성합니다. 캐스팅 버전만 바뀌고 실제 배역이 같으면 재사용합니다. 생성 요청 UUID는 변경되지 않는 원래 작업에 연결됩니다. 만료·무효화된 작업을 새로 생성할 때는 새 UUID가 필요합니다.

완성된 문장이 하나도 없는 `failed` 작업은 새 요청 UUID에 돌려주지 않습니다. 그 작업을 `invalidated`/`SUPERSEDED`로 바꾸고 새 작업을 만듭니다. 재시도 횟수를 다 쓴 작업이나 AI 서비스가 기록을 잃은 작업이 같은 배역으로 계속 되돌아와 다시 만들 수 없던 문제를 막기 위한 규칙입니다. 같은 요청 UUID의 재전송은 여전히 원래 작업을 돌려주고, `partial` 작업은 완성된 문장이 있으므로 지금처럼 공유합니다. 응답을 받지 못한 timeout 뒤 중복 합성을 피하려면 새 요청 대신 `/retry`를 사용합니다(같은 외부 idempotency key). 새 작업의 반복 생성은 생성 route의 요청 제한(IP·route당 60초 20회)과 AI 서비스의 문장 캐시로 제한됩니다.

문장 결과는 pending/completed/failed, 작업은 queued/running/partial/completed/failed/invalidated입니다. 성공한 문장을 유지하고 실패한 문장만 최대 3개 attempt로 재시도합니다. 응답을 받지 못한 Timeout은 동일 attempt UUID를 외부 idempotency key로 재전송합니다(최대 3회). 프로세스 종료로 남은 submitting lease는 60초 후 명시적 retry로 복구합니다. GET이 외부 상태를 폴링하며 별도 상시 worker는 구성하지 않았습니다. 외부 호출 중 DB 트랜잭션을 유지하지 않습니다.

상태 폴링이 실패했을 때의 처리는 오류에 따라 다릅니다.

- 다시 시도할 수 있는 오류(`TIMEOUT`, `UNAVAILABLE`)는 작업을 바꾸지 않고 마지막 상태를 그대로 돌려줍니다. 같은 attempt의 폴링이 `AI_POLL_GRACE_SECONDS`(기본 120, 0~600) 동안 계속 실패한 뒤에만 `failed`로 바꿉니다. 0이면 첫 실패에 바로 `failed`가 됩니다. 실패가 시작된 시각은 프로세스 메모리에 두므로 재시작하면 다시 셉니다.
- AI 서비스가 작업을 모른다고 답하면(`NOT_FOUND`) 기록과 오디오를 함께 잃은 것으로 보고, 모든 문장을 `pending`으로 되돌려 현재 attempt를 같은 idempotency key로 다시 제출합니다. attempt당 최대 3회이며 그 뒤에는 `failed`/`NOT_FOUND`가 됩니다. 이 작업도 새 요청 UUID로 새로 만들 수 있습니다.
- 그 밖의 오류는 지금처럼 `failed`(완성된 문장이 있으면 `partial`)로 기록합니다.

끝난 작업은 더 폴링하지 않으므로, AI 서비스가 기록과 오디오를 잃은 채 다시 뜨면 그 작업의 링크는 만료될 때까지(최대 TTL) 403/404로 답합니다. 그래서 링크가 살아 있는 작업은 `GET /story-jobs/:id`에서 `AI_LINK_CHECK_SECONDS`(기본 30, 0~600, 0이면 매번)마다 한 번 외부 작업을 조회합니다. 외부 작업이 없으면(`NOT_FOUND`) 위와 같은 방식으로 다시 제출하고, 응답의 작업은 같은 ID로 `queued`가 되어 죽은 링크가 바로 사라집니다. 다시 제출할 수 없으면(attempt당 3회 초과) 작업을 `invalidated`/`CACHE_EXPIRED`로 끝내 앱이 새 작업을 준비하게 합니다. 링크가 있는 작업에 새 요청 UUID로 생성 요청이 오면(앱의 "다시 준비") 주기를 기다리지 않고 바로 이 조회를 한 번 합니다. 그 밖의 조회 실패는 링크에 대해 아무것도 말해 주지 않으므로 무시합니다.

재시도 attempt가 끝나면 앞선 attempt의 외부 작업을 한 번 더 조회해 이미 완성된 문장의 URL과 만료 시각을 새로 받습니다. 작업 만료는 가장 이른 문장 기준이라, 이 조회가 없으면 재시도로 방금 완성한 작업이 첫 attempt의 만료 시각에 곧 무효화됩니다. 조회에 실패하면 예전 만료 시각을 유지합니다.

기본 캐시 TTL은 300초이며 `AI_AUDIO_CACHE_TTL_SECONDS`(30~3600)와 실제 제공자의 문장별 `expiresAt` 중 빠른 시점을 사용합니다. HTTP 제공자가 완료 결과의 URL 만료 시각을 주지 않으면 INVALID_RESPONSE로 처리합니다. HTTPS 호스트 허용 목록 검증은 HTTP adapter가 수행합니다. 모델 변경 시 `AI_MODEL_VERSION`도 변경해야 합니다.

목소리 철회·가족 탈퇴·샘플 삭제는 DB 트리거로 관련 작업 전체를 즉시 invalidated로 만들고 모든 문장 URL을 제거합니다. 늦은 응답은 복구할 수 없습니다. 동화·캐스팅·adapter 변경은 다음 조회/생성/재시도 때 재검증합니다. 이미 기기에 전달된 외부 URL을 백엔드가 회수할 수는 없으므로 제공자는 짧은 만료, 비공개 접근, 음성 삭제 시 파생 오디오 제거를 보장해야 합니다. 이는 실제 제공자와 아직 검증되지 않았습니다.

Mock은 상태 시뮬레이션입니다. 응답에 `simulated: true`, `audioReady: false`, `audioUrl: null`을 반환합니다. 파일이나 실제 음성이 생성되었다고 표시하지 않습니다. 이 문단은 실제 AI 서비스가 연결되기 전의 Mock 동작을 설명합니다. 2026-11-22 현재 배포 서버는 `AI_ADAPTER=http`이며, 실제 서비스와의 만료·재준비 확인 결과는 [AI 서비스 문서](../../ai/docs/deployment.md)에 있습니다.
