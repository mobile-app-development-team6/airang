# BE-15 동화 콘텐츠·역할·가족 캐스팅

Bearer 인증으로 GET `/api/v1/stories`, GET `/stories/:id`, GET/PUT `/families/:familyId/stories/:storyId/casting`을 제공합니다. 동화 상세는 실제 DB의 역할과 순서 있는 문장을 반환하며 음성이 만들어진 것처럼 audioUrl을 넣지 않습니다.

`StoryCasting1794480900000`은 story_roles/story_sentences, family_story_castings/story_casting_assignments를 만듭니다. 역할·문장 ID/순서 unique와 역할 FK, 캐스팅-가족/동화 FK, 멤버-가족 복합 FK를 적용합니다. 기존 catalog의 역할·문장 JSON을 migration에서 정규화하고 이후 seed는 누락 항목만 추가하여 편집을 덮어쓰지 않습니다. 동화 실행 API는 정규화된 역할·문장이 기준이며 향후 콘텐츠 편집기는 이 테이블도 함께 관리해야 합니다.

미설정 캐스팅은 version0/빈 assignments입니다. PUT은 `{version,assignments:[{roleId,memberId}]}`로 실제 동화의 모든 역할을 정확히 한 번씩 배정합니다. 같은 사람이 여러 역할을 맡을 수 있습니다. 가족 멤버만 조회·변경할 수 있고 외부 사용자·알 수 없는 역할·중복/누락 역할·null 입력은 거부합니다. 가족 row lock과 version으로 동시 변경을 직렬화하고 stale version은 409입니다. 캐스팅만으로 음성 이용 동의를 생성하지 않으며 실제 ready voice와 동의는 BE-16/17에서 검증해야 합니다.

멤버가 가족에서 제거되면 FK가 해당 캐스팅 항목을 제거합니다. 남은 멤버가 현재 version으로 다시 전체 역할을 배정해야 합니다. 캐스팅이 불완전한 상태에서 음성을 생성해서는 안 됩니다.

Node24.22.3·PostgreSQL17에서 전체 Jest HTTP55(동화4 추가), 10개 migration 전체 up/down/up 통합, typecheck/build/lint 통과. 실제 역할3/문장4·순서·텍스트, 전체 역할/가족 구성원 검증, 동시 version 충돌, 멤버 제거 FK 정리를 확인했습니다. 기존 시드가 있는 로컬 DB에 CLI migration을 적용해 역할3/문장4 backfill과 seed 재실행0도 확인했습니다. 실제 AI 음성·Android 동화 화면·외부 콘텐츠 계약은 미검증이며 제공하는 텍스트는 개발 예제 표시를 유지합니다.
