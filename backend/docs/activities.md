# BE-12 활동 기록 CRUD

Bearer 인증된 `/api/v1/families/:familyId/activities`에서 POST·GET 목록, `/:id`에서 GET·PATCH·DELETE를 제공합니다. DB 가족 소속을 확인하고 같은 가족 구성원만 조회할 수 있으며 **작성자만** 수정·삭제할 수 있습니다. family owner도 타 작성자의 기록을 바꾸지 않습니다.

POST: `{kind,childId,durationSeconds,reaction,idempotencyKey,contentId?,title?,memo?,photoMediaIds?,neighborhood?,happenedAt?}`. kind는 play/outing/story/memory, reaction은 즐거워요/괜찮아요/아쉬워요, 시간은 1~86400초, 메모는 최대200자, 사진은 같은 가족의 ready image 최대5개입니다. 사진·아이의 다른 가족 ID는 거부합니다. play/story는 게시 콘텐츠 ID가 필수이며 제목은 서버 콘텐츠를 사용합니다. outing은 장소 콘텐츠 또는 직접 작성 제목, memory는 직접 제목을 사용합니다. 동네는 outing만 받습니다. 시간은 생일 이후이고 미래5분을 초과할 수 없습니다.

서버는 작성자·아이 표시 이름, 콘텐츠 제목, 사건 당시 연령을 snapshot으로 저장합니다. 클라이언트 authorId/childName/title 위조를 거부하고 이후 프로필 이름 변경이나 기록 수정이 snapshot을 바꾸지 않습니다. seconds를 분으로 반올림해 저장하지 않습니다. createdAt은 서버 저장 시간이고 happenedAt은 사건 시간입니다. 기존 Android의 createdAt을 사건 날짜로 쓰려면 Real adapter가 happenedAt으로 매핑해야 합니다.

생성은 사용자/가족/키 unique와 원본 payload hash로 멱등성을 검증합니다. 동일 동시 요청은 하나만 저장합니다. PATCH는 `{version,durationSeconds?,reaction?,memo?,photoMediaIds?}`를 사용하고 현재 버전과 다르면 409 VERSION_CONFLICT입니다. DELETE는 `?version=<현재버전>`을 요구합니다. 삭제는 tombstone과 증가한 version을 저장하며 반복 삭제는 204, 과거 생성 키 재시도는 409로 복원을 차단합니다. 같은 키·같은 내용인데 그 기록이 이미 삭제된 경우의 코드는 `ALREADY_DELETED`이고, 같은 키에 다른 내용을 보낸 경우만 `IDEMPOTENCY_CONFLICT`입니다. 응답을 받지 못해 같은 요청을 보관하던 클라이언트는 `ALREADY_DELETED`를 받으면 그 요청을 버리고, 다시 저장할 때 새 키를 써야 합니다. 원래 미디어 파일은 기록 삭제만으로 임의 삭제하지 않습니다.

목록: limit 기본20/최대100, opaque cursor, kind, childId, from(포함)/to(미포함) ISO 시간 필터입니다. happenedAt·ID 내림차순으로 `{items,nextCursor}`를 반환합니다. timestamp를 밀리초 정밀도로 저장해 JS cursor와 DB 정렬의 미세초 차이에 따른 누락을 막습니다. 잘못된 cursor·날짜 범위는 400입니다. 사진은 별도 한 번의 batch query로 연결하고 ready 파일만 노출합니다.

Migration `Activities1794480800000`은 activities/activity_photos와 아이-가족·미디어-가족 복합 FK, 키 unique 및 목록·이력 인덱스를 만듭니다. 놀이 추천은 실제 최근7일의 활성 놀이 기록 빈도×10 및 아쉬워요 횟수×5를 기존 추천 빈도·mood 점수에 더합니다. 삭제 기록은 제외합니다.

Node24.22.3·PostgreSQL17에서 전체 Jest HTTP45(활동6 추가), 9개 migration up/down/up 통합, typecheck/build/lint 통과. 실제 파일·사진 가족 검증, 동시 생성, 작성자·가족 권한, 위조 metadata, 생일/미래시간·메모·중복사진 검증, 62초 보존·snapshot·version 충돌, memory/outing CRUD·cursor·필터, 삭제 재요청, 활동 반응 추천 반영을 확인했습니다. Android UI의 PL-05~06/RC-01~02 정책은 기존 저장소 문서에서 확인했으며 실제 앱 네트워크 연결은 미검증입니다.
