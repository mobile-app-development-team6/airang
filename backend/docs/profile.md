# BE-08 프로필·설정·찜

모든 API는 `/api/v1/users/me` 아래에서 Bearer 세션의 사용자만 대상으로 합니다. 클라이언트 userId·role을 받지 않습니다.

| Method | 경로 | 동작 |
| --- | --- | --- |
| PATCH | `/users/me` | `{displayName}` trim 후 1~80자로 변경, 실제 DB 값 반환 |
| GET | `/users/me/settings` | 본인 설정 조회 |
| PATCH | `/users/me/settings` | notificationsEnabled/weeklyReportEnabled(boolean), locale(ko/en) 부분 저장 |
| GET | `/users/me/favorites` | 본인의 게시 콘텐츠 찜 목록 |
| PUT | `/users/me/favorites/:contentId` | 게시 콘텐츠를 찜, 중복·동시 요청은 하나만 저장, 204 |
| DELETE | `/users/me/favorites/:contentId` | 본인 찜 해제, 반복 호출도 204 |

설정을 저장한 적이 없으면 명시적 기본 정책 `{notificationsEnabled:true,weeklyReportEnabled:true,locale:"ko"}`를 조회 결과로 반환합니다. PATCH는 user_settings에 upsert하고 지정하지 않은 기존 값을 보존합니다. 빈 PATCH·null·문자열 boolean·미정의 필드는 거부합니다. 이메일 변경·비밀번호 변경·소셜 로그인·실제 알림 발송은 이 endpoint가 수행하지 않습니다.

찜 목록은 limit(기본20/최대100), UUID cursor, kind(play/story/place)를 검증합니다. `{items,nextCursor}`로 반환하며 미게시 콘텐츠는 제외합니다. 콘텐츠는 공유 잠금으로 게시 여부를 확인한 뒤 `(user_id,content_id)` PK로 중복을 제한합니다. 타 사용자의 찜을 조회하거나 삭제할 수 없습니다. 콘텐츠·사용자 삭제 시 FK cascade를 적용합니다.

Migration `UserPreferences1794480500000`과 실제 PostgreSQL 기반 HTTP 검증을 제공합니다. Node 24.22.3에서 전체 Jest HTTP 29개(프로필4 추가), 6개 migration 전체 up/down/up 통합, typecheck/build/lint 통과. 프로필·설정 DB 저장, 사용자 격리, mass assignment 거부, 동시 찜·해제·페이지·필터·미게시 제외를 검증했습니다. 실제 앱·알림 제공자 연동 및 외부 상세 명세는 미검증입니다.
