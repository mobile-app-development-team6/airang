# BE-13 나들이: 로컬 구현과 외부 의존성

**실제 장소 데이터·외부 제공자 연결은 미완료입니다.** 상세 명세 접근 실패와 제공자/계약/키 부재로 이 부분을 완료했다고 보고하지 않습니다. 현재 PR은 아래 로컬 API만 구현하며 Issue #21은 열린 상태로 유지합니다.

- GET `/api/v1/places`: 게시 장소 catalog 목록. limit/cursor/ageMonths/maxDurationMinutes/neighborhood 필터
- GET `/api/v1/places/:id`: 게시 장소 상세
- GET `/api/v1/families/:familyId/place-recommendations?childId=...`: 가족 소속·활성 아이를 검증하고 서버 생일에서 연령 계산. client ageMonths 입력 거부
- POST `/api/v1/families/:familyId/outings`: 활동 기록 계약에서 kind를 outing으로 고정해 실제 DB에 저장. 직접 제목 또는 실제 게시 장소 ID 사용 가능

모두 Bearer 인증을 사용합니다. 가족 추천은 `{items,nextCursor,method:"catalog-filter-v1",liveProviderConnected:false,catalogAvailable,emptyReason}`를 반환합니다. 데이터가 없으면 PLACE_DATA_NOT_CONFIGURED, 조건이 맞지 않으면 NO_MATCHING_PLACES입니다. 실제 장소 제공자를 연결한 것처럼 허구의 장소·영업시간·추천 결과를 넣지 않습니다. 직접 기록은 장소 제공자가 없어도 가능하며 이후 공개 후기의 비공개 원본으로 사용할 수 있습니다.

기존 catalog_items와 activities를 재사용해 불필요한 DB 테이블은 만들지 않았습니다. Source·developmentOnly를 반환해 데이터 성격을 구분합니다. 실제 외부 API의 인증·rate limit·오류·갱신·라이선스·영업 정보 최신성은 제공자 선정 후 추가 검증해야 합니다.

Node24.22.3·PostgreSQL17에서 Jest HTTP48(나들이3 추가), typecheck/build/lint 통과. 실제 데이터가 없는 상태·직접 나들이 저장/중복 방지·서버 연령/동네 필터·상세·가족 격리·위조 age/kind 거부를 검증했습니다. 필터 테스트의 장소는 임시 schema 안의 명시적 test fixture이며 운영 장소 데이터가 아니고 테스트 후 제거합니다. BE-23 공유는 실제 제공자 없이도 이미 저장 가능한 직접 나들이 기록에 의존할 수 있습니다.
