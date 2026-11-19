# 동네 기반 장소 조회

이번 버전의 Android 실제 서버 모드는 지역 목록 → 구/군 선택 → 확인된 동 선택으로 장소를 조회합니다. `GET /api/v1/places/areas`는 Bearer 인증이 필요하며 현재 게시된 장소의 실제 주소와 저장된 동 이름을 집계합니다. 응답은 `{items:[{district,placeCount,unassignedNeighborhoodCount,neighborhoods:[{name,placeCount}]}],unassignedDistrictCount}`입니다. 미확인 동을 주소·좌표로 추정하지 않습니다.

선택값은 `GET /places?district=동작구&neighborhood=상도동&limit=20`처럼 URL 인코딩하여 정확 일치로 전달합니다. 전체는 필터를 생략하며 초기화는 두 필터와 cursor를 모두 제거합니다. 다음 페이지에는 같은 필터와 반환된 UUID cursor를 유지합니다. 구/군만 선택하면 동 이름 미확인 장소도 포함됩니다. 일치하지 않으면 빈 items와 null cursor입니다.

연령·체류시간 미확인 및 자동 추천 보류 장소도 지역 기반 목록에서 확인할 수 있습니다. 이동시간을 체류시간으로 연결하지 않으며 기준역·이동시간·유모차 필터는 제공하지 않습니다. 기존 연령·체류시간 필터와 아이 추천 API는 호환 목적으로 유지하되, Android 목록에서는 연령 적합 판정을 표시하지 않습니다. 아이의 실제 이용 가능 여부는 상세의 입장·프로그램·보호자·거주 조건을 확인합니다.

공개 공통 콘텐츠 `/content/places`의 기존 계약은 그대로이며 `district`는 인증된 `/places` 및 가족 장소 추천 query에서 지원합니다.
