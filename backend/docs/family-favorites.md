# 가족 장소 찜

`GET /api/v1/families/:familyId/favorite-places?limit=20&cursor=<UUID>`는 현재 가족 구성원의 공유 장소 찜을 `{items,nextCursor}`로 반환합니다. 공개된 place만 포함하고 UUID 오름차순으로 조회합니다. nextCursor=null이면 마지막입니다.

`PUT/DELETE /families/:familyId/favorite-places/:id`는 body 없이 호출하며 추가·해제 모두 멱등 204입니다. owner/member 모두 공유 목록을 변경할 수 있습니다. 가족에 속하지 않거나 제외된 사용자는 404입니다. 추가는 게시된 장소만 허용합니다. 구성원 제거와 찜 변경은 가족 잠금으로 직렬화합니다.

기존 `/users/me/favorites`는 개인 놀이·동화·장소 찜으로 유지합니다. 개인 찜은 자동 복사하지 않습니다. Android 장소 상세는 가족 장소 찜을 사용하며 나들이와 마이에서 **가족이 찜한 장소**를 볼 수 있습니다. **내 찜 목록**은 기존 개인 목록입니다. 공유 목록은 새로고침하여 다른 구성원의 변경을 반영합니다. 가족 변경 시 공유 상태는 새 가족 범위로 다시 생성됩니다.
