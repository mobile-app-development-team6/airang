# 동화 읽기·재생 기록 (BE-18)

직접 읽기·직접 녹음은 AI 없이 사용할 수 있습니다. 진행률과 읽은 시간은 `progressSource: client-reported`이며 실제 청취·읽기 여부를 서버가 증명하지 않습니다. Mock 음성 생성의 성공 상태를 실제 재생으로 간주하지 않습니다.

| API (`/api/v1`) | 입력/동작 |
| --- | --- |
| POST `/families/:familyId/stories/:storyId/reading-sessions` | childId, idempotencyKey. 같은 가족의 활성 아이·공개 동화로 새 읽기 세션 |
| GET `/reading-sessions/:id` | 현재 가족 구성원인 세션 작성자만 개인 진행 조회 |
| PUT `/reading-sessions/:id/progress` | version, position, elapsedSeconds, idempotencyKey. 실제 문장 위치·0~86400 누적 초·감소 금지 |
| POST `/reading-sessions/:id/completions` | reaction, memo(200자). 세션이 완료 요청의 멱등 키 |
| POST `/families/:familyId/stories/:storyId/recordings` | sentenceId, mediaId, shareWithFamily:true, idempotencyKey |
| GET `/families/:familyId/stories/:storyId/recordings` | 가족용 녹음 메타데이터, 비공개 media API로 재생 |
| DELETE `/story-recordings/:id` | 본인 연결만 삭제, 204; 원본 업로드 파일 삭제는 media API |

version 경쟁 시 409, 동일 progress UUID와 동일 본문 재전송은 재적용하지 않습니다. 같은 UUID의 다른 본문은 409입니다. 마지막 문장 위치와 최소 1초가 있어야 완독할 수 있습니다. 되감기는 가능하지만 누적 시간은 감소할 수 없습니다. 동화 텍스트 변경은 기존 미완료 세션 진행/완독을 409로 차단하며 새 세션이 필요합니다.

완독과 story 활동 기록은 같은 DB 트랜잭션으로 생성합니다. 중복·동시 완료는 활동 1개, 62초 등 초 단위를 그대로 보존합니다. 이후 활동이 삭제되어도 완료 재전송으로 다시 생성하지 않습니다. 다른 반응/메모로 완료 재전송하면 409입니다. 새로운 읽기 회차는 새 세션을 생성합니다.

직접 녹음은 본인이 업로드한 ready `recording` WAV와 현재 문장만 연결하고 가족 공유에 명시적으로 동의해야 합니다. 타인의 파일이나 목소리 등록용 `voice` 샘플은 사용할 수 없습니다. 파일 삭제·본문 변경 시 녹음 목록에서 즉시 제외됩니다. 한 사람이 한 문장에 가지는 녹음은 하나입니다. 같은 문장을 다시 녹음해 등록하면 이전 녹음은 삭제 처리되어 목록에서 빠지고, 다른 녹음이 쓰지 않는 이전 파일은 `deleting`으로 바뀌어 정리 작업이 지웁니다. 목록은 최신순이며, 이 규칙 이전에 남은 중복이 있어도 최신 녹음이 먼저 옵니다. 이전에는 다시 녹음할 때마다 줄이 늘어 앱이 예전 녹음을 재생했습니다. 가족 외부에는 파일 및 메타데이터를 공개하지 않습니다. 실제 Android 재생기/AI 서비스 연동은 미검증입니다.
