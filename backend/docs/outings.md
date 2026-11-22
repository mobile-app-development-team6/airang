# BE-13 나들이: 동작구 조사 데이터와 추천 제한

2026-11-22 추가: 실제 기준역 ID·노선 검색과 도보 포함 30/60/90분 대중교통 조건은 [대중교통 조회 계약](transit-outings.md)을 참고하세요. 기존 maxDurationMinutes는 장소 체류시간이며 추천 검토 보류 조건은 유지합니다. 역 검색은 키 없이 동작하며 이동시간 계산에만 TMAP 키 설정과 실연동 검증이 필요합니다.

2026-11-18 동작구 재검증 조사 53곳을 수록했습니다. 실제 외부 제공자의 실시간 영업·예약·길찾기 연결은 미완료이며, 이 데이터는 확인일이 있는 정적 조사 자료입니다. Issue #21의 외부 제공자 범위는 별도 작업입니다.

## 반영 범위

- 원본 53곳과 제외·보류 15건은 `place_research_imports`의 버전별 스냅샷 및 `place_research_records`의 최신 조사 값으로 보존합니다. 두 테이블은 클라이언트에 직접 공개하지 않습니다.
- 주소 재확인 대상 `G002`(참새어린이공원)는 `published=false`입니다. 목록과 상세, `/content/places` 경로 모두에서 숨깁니다. 나머지 52곳은 확인/미확인 상태를 표시하는 정보용 목록·상세로 제공합니다.
- 저장 좌표는 23곳이고 공개 장소 중 좌표가 있는 곳은 22곳입니다. 나머지는 `location=null`이며 지도 원점이나 동 중심점으로 대체하지 않습니다. 대표점은 출입구를 뜻하지 않습니다.
- 공식 연나이·출생연도·취학·거주/보호자 자격과 회차 시간은 `details.eligibility`, `sessions`, `officialDurationsByScope`에 보존합니다. 단순 월령이나 전체 체류시간으로 변환하지 않습니다.
- 53곳 모두 `minAgeMonths`, `maxAgeMonths`, `durationMinutes`는 null입니다. 이용 자격 판정이 구현되기 전에는 `details.recommendation.automaticEligible=false`로 자동 연령/시간 추천에서 제외합니다. 조건부 평가 15곳을 무조건 이용 가능으로 처리하지 않습니다.
- 장소별 예정 휴관·최신 공지 확인 범위·미확인 정보는 응답에 포함합니다. 실시간 영업중/예약 가능 표시를 제공하지 않습니다. 사진은 복사하지 않았으며 자동 수집하지 않습니다.
- 검토 질문, 이전 스냅샷, 상세 필드 검증 로그는 앱 응답에서 제외합니다. 원문 URL의 임시 servlet 세션 식별자는 자료 준비 시 제거합니다. 지도 좌표에는 OSM 제공자·출처·라이선스·출처표시를 유지합니다.

## 자료 갱신

1. 조사 CSV의 기존 `place_id`를 유지하면서 값과 출처·확인일·공개 상태를 수정합니다.
2. `node scripts/prepare-dongjak.mjs <검증 CSV가 있는 폴더>`로 `data/places/dongjak-2026-11-18.json`을 재생성합니다. 원본 파일은 덮어쓰지 않습니다.
3. 테스트와 PR 검토 후 배포합니다. `node scripts/start-hosted.mjs`는 migration 후 자료를 반영하고 비공개 DB 권한을 적용한 뒤 API를 시작합니다. 개발용 놀이·동화 시드는 실행하지 않습니다.
4. 수동 반영 시 대상 DB의 migration을 먼저 실행한 뒤 `npm run import:places`를 실행합니다. 실패하면 트랜잭션 전체가 취소됩니다. 운영 자격 정보는 Git 제외된 환경 파일 또는 호스팅 비밀 변수만 사용합니다.

자료 내용 해시와 안정 UUID로 재실행 시 중복 생성을 막습니다. 동일 자료 재실행은 기존 편집을 덮어쓰지 않고, 변경된 자료는 해당 출처의 장소만 갱신하며 이전 버전 스냅샷을 유지합니다. 새 자료에서 빠진 기존 장소는 삭제 대신 비공개로 전환합니다. 놀이·동화·다른 출처의 장소 및 사용자 활동은 건드리지 않습니다. 조사 자료가 있는 상태에서 스키마를 되돌리려 하면 데이터 손실을 막기 위해 migration rollback을 거부합니다.

## API

- GET `/api/v1/places`: 게시 장소 catalog 목록. limit/cursor/ageMonths/maxDurationMinutes/neighborhood 필터
- GET `/api/v1/places/:id`: 게시 장소 상세
- GET `/api/v1/families/:familyId/place-recommendations?childId=...`: 가족 소속·활성 아이를 검증하고 서버 생일에서 연령 계산. client ageMonths 입력 거부
- POST `/api/v1/families/:familyId/outings`: 활동 기록 계약에서 kind를 outing으로 고정해 실제 DB에 저장. 직접 제목 또는 실제 게시 장소 ID 사용 가능

위 나들이 경로는 Bearer 인증을 사용합니다. 공통 콘텐츠 경로 `/api/v1/content/places`와 `/api/v1/content/places/:id`도 동일한 공개 제한을 적용합니다. 가족 추천은 `{items,nextCursor,method:"catalog-filter-v1",liveProviderConnected:false,catalogAvailable,recommendationReviewRequired,emptyReason}`를 반환합니다. 데이터가 없으면 PLACE_DATA_NOT_CONFIGURED, 게시된 자료는 있으나 자동 추천 자격을 판정할 수 없으면 PLACE_RECOMMENDATION_REVIEW_REQUIRED, 추천 가능한 자료에서 조건이 맞지 않으면 NO_MATCHING_PLACES입니다. 직접 기록 및 조회한 게시 장소로 방문 기록을 남기는 것은 가능합니다.

기존 catalog_items와 activities를 재사용하며 조사 원본·이력은 별도 보관합니다. 실제 자료는 developmentOnly=false, 출처는 AIRANG Dongjak research와 확인일로 표시합니다. 신규 nullable 필드는 장소에만 허용하며 놀이·동화의 필수 월령·시간 제약은 유지합니다. 외부 API 및 실제 이용 자격 자동 판정은 별도 검증 대상입니다.

Node24.22.3·PostgreSQL17에서 전체 HTTP API 114개, 단위 6개, migration up/down/up 통합 1개, typecheck/build/lint를 통과했습니다. 실제 조사 자료를 격리된 로컬 테스트 schema에 반영해 멱등/동시 실행·52곳 공개·G002 숨김·미확인 월령/시간·원본 비노출·추천 보류·자료 갱신·출처 충돌 전체 롤백·데이터가 있는 스키마 rollback 거부를 검증했습니다. Docker 운영 이미지에서 데이터 53곳 로드 및 공개 대상 52곳도 확인했습니다. 테스트 schema는 종료 후 제거합니다. BE-23 공유는 실제 제공자 없이도 이미 저장 가능한 직접 나들이 기록에 의존할 수 있습니다.
