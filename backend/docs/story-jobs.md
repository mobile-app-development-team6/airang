# 동화 생성 작업 (BE-17)

인증된 가족 구성원만 생성·조회·재시도할 수 있습니다. 서버에 저장된 공개 동화 문장, 가족 캐스팅, 명시적으로 동의한 ready 목소리를 사용합니다. 클라이언트의 문장·외부 voice ID는 받지 않습니다.

| API | 동작 |
| --- | --- |
| POST `/api/v1/families/:familyId/stories/:storyId/jobs` | `{idempotencyKey: UUID}`로 생성 또는 캐시 재사용, 202 |
| GET `/api/v1/story-jobs/:id` | 저장 상태와 문장별 결과, 진행 중인 외부 작업 조회 |
| POST `/api/v1/story-jobs/:id/retry` | 새 UUID로 제한된 명시적 재시도, 202 |

가족·동화 본문/순서·캐스팅의 실제 목소리 ID와 generation·adapter·모델 버전으로 캐시 키를 생성합니다. 캐스팅 버전만 바뀌고 실제 배역이 같으면 재사용합니다. 생성 요청 UUID는 변경되지 않는 원래 작업에 연결됩니다. 만료·무효화된 작업을 새로 생성할 때는 새 UUID가 필요합니다. 실패한 작업은 새 요청 UUID로도 재합성하지 않고 명시적 retry를 요구합니다.

문장 결과는 pending/completed/failed, 작업은 queued/running/partial/completed/failed/invalidated입니다. 성공한 문장을 유지하고 실패한 문장만 최대 3개 attempt로 재시도합니다. 응답을 받지 못한 Timeout은 동일 attempt UUID를 외부 idempotency key로 재전송합니다(최대 3회). 프로세스 종료로 남은 submitting lease는 60초 후 명시적 retry로 복구합니다. GET이 외부 상태를 폴링하며 별도 상시 worker는 구성하지 않았습니다. 외부 호출 중 DB 트랜잭션을 유지하지 않습니다.

기본 캐시 TTL은 300초이며 `AI_AUDIO_CACHE_TTL_SECONDS`(30~3600)와 실제 제공자의 문장별 `expiresAt` 중 빠른 시점을 사용합니다. HTTP 제공자가 완료 결과의 URL 만료 시각을 주지 않으면 INVALID_RESPONSE로 처리합니다. HTTPS 호스트 허용 목록 검증은 HTTP adapter가 수행합니다. 모델 변경 시 `AI_MODEL_VERSION`도 변경해야 합니다.

목소리 철회·가족 탈퇴·샘플 삭제는 DB 트리거로 관련 작업 전체를 즉시 invalidated로 만들고 모든 문장 URL을 제거합니다. 늦은 응답은 복구할 수 없습니다. 동화·캐스팅·adapter 변경은 다음 조회/생성/재시도 때 재검증합니다. 이미 기기에 전달된 외부 URL을 백엔드가 회수할 수는 없으므로 제공자는 짧은 만료, 비공개 접근, 음성 삭제 시 파생 오디오 제거를 보장해야 합니다. 이는 실제 제공자와 아직 검증되지 않았습니다.

Mock은 상태 시뮬레이션입니다. 응답에 `simulated: true`, `audioReady: false`, `audioUrl: null`을 반환합니다. 파일이나 실제 음성이 생성되었다고 표시하지 않습니다. 실제 AI 계약·키·오디오 만료/철회 보장 검증이 없어 이슈 #25는 열린 Blocked 상태입니다.
