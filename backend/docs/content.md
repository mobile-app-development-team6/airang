# BE-09 콘텐츠 DB·시드

`catalog_items`는 놀이·동화·장소의 공통 검색 필드, 연령(개월), 소요 시간, 준비물, 동네, 상세 JSON, 출처, 개발용 표시, 게시 여부를 저장합니다. `Catalog1794480400000` migration과 TypeORM `CatalogItem` entity를 제공합니다. 장소용 schema는 준비했지만 외부 장소 데이터나 영업 정보는 아직 가져오지 않았습니다.

`npm run migration:run` 후 `npm run seed`를 실행합니다. 시드는 프로젝트에서 새로 작성한 개발 예제 놀이 3개와 창작 동화 1개를 저장합니다. 동화는 역할 3개·문장 4개로 구성되며 오디오 생성 결과를 포함하지 않습니다. 모든 예제는 `developmentOnly:true`, 출처 `AIRANG original development seed`로 반환합니다. 이는 실제 사용자 활동·외부 추천 성능·검증된 운영 콘텐츠를 뜻하지 않습니다.

시드는 고정 UUID와 INSERT ON CONFLICT DO NOTHING을 사용하며 트랜잭션으로 저장합니다. 재실행해 중복 생성하거나 관리자의 편집을 덮어쓰지 않습니다. 빈 로컬 DB에서 첫 실행은 4개, 다음 실행은 0개를 추가함을 검증했습니다. 운영 DB 작업은 하지 않았습니다.

공개된 비개인 콘텐츠 조회 API:

- GET `/api/v1/content/plays`, `/stories`, `/places`
- GET `/api/v1/content/:kind/:id` (kind는 plays/stories/places)
- 목록 query: limit(기본20/최대100), cursor(UUID), ageMonths(0~216), maxDurationMinutes(1~240), neighborhood(최대80자)
- 응답: `{items,nextCursor}`. UUID 순으로 안정적으로 조회하고 다음 페이지가 없으면 null입니다.

published=false 콘텐츠는 목록·상세에서 제외하고 종류가 다른 ID도 404로 처리합니다. 파라미터는 DTO에서 검증하고 SQL 값을 바인딩합니다. 실제 외부 장소 제공자가 없으므로 장소 목록은 빈 결과입니다. 허구의 장소를 실서비스 데이터로 표시하지 않습니다. 사진·음성 URL을 시드로 만들어 생성 완료를 흉내 내지 않습니다.

Node 24.22.3·PostgreSQL 17에서 Jest HTTP 25개(콘텐츠4 추가), typecheck/build/lint, 전체 5개 migration up/down/up 통합, 실제 CLI migration 적용 및 seed 4→0을 검증했습니다. 콘텐츠 테스트는 재실행·편집 보존·페이지 중복 방지·연령/시간 필터·미게시 제외·잘못된 DTO·실제 동화 텍스트·빈 장소 목록을 확인합니다. 실제 Android/외부 AI/장소 제공자 연동은 미검증입니다.
