# BE-07 아이 프로필·준비물

Bearer 인증된 `/api/v1/families/:familyId/children` 및 `/supplies`를 제공합니다. 모든 요청에서 DB 가족 소속을 확인합니다. 아이 프로필은 모든 멤버가 읽을 수 있고 owner만 생성·수정·삭제할 수 있습니다. 준비물은 소속 멤버가 관리할 수 있습니다. 이는 외부 상세 명세를 읽지 못한 상태의 기본 정책입니다.

아이: GET 목록, GET `/:id`, POST `{nickname,birthDate,idempotencyKey}`, PATCH `/:id` `{nickname?,birthDate?}`, DELETE `/:id`. 이름은 trim 후 1~40자이며 생일은 엄격한 YYYY-MM-DD 유효 날짜이고 1900-01-01부터 현재 한국 날짜까지입니다. 활성 아이는 가족당 최대 20명입니다.

준비물: GET 목록, POST `{name,available,idempotencyKey}`, PATCH `/:id` `{name?,available?}`, DELETE `/:id`. 이름은 trim 후 1~80자이고 available은 boolean입니다. 활성 준비물은 가족당 최대 100개입니다. 활성 이름은 가족 안에서 공백·대소문자를 정규화한 unique 제약으로 중복을 방지합니다.

생성 키는 UUID입니다. 가족 row lock과 키 unique로 동시 요청을 직렬화하고 최초 payload hash를 보존합니다. 동일 키·내용은 현재 항목을 반환하며 키의 다른 내용은 409입니다. 수정 시 빈 객체·null·정의하지 않은 userId/familyId는 거부합니다. 아이·준비물은 soft delete하여 향후 활동 이력을 보존하고, 삭제 항목의 생성 키를 재시도해 복원하는 동작도 409로 막습니다. 삭제한 이름으로 다른 키의 새 준비물을 생성할 수 있습니다.

Migration `ChildrenSupplies1794480300000`은 children/supplies, 가족 FK, 멱등 키·활성 이름 unique 및 조회 인덱스를 생성합니다. children에는 향후 활동의 가족 일치 FK를 위한 `(id,family_id)` unique가 있습니다. 타 가족이나 존재하지 않는 항목은 404이며 권한 없는 아이 변경은 403입니다.

Node 24.22.3·PostgreSQL 17에서 Jest 실제 HTTP 인증·가족·아이/준비물 21개, 전체 migration up/down/up 통합 1개, typecheck/build/lint를 통과했습니다. HTTP 검증 중 TypeORM UPDATE 반환 형식 차이를 발견해 명시적 SELECT CTE로 반환 DTO와 미존재 404를 바로잡았습니다. 기존 초대 취소 endpoint도 같은 형식으로 보완하고 미존재 초대의 404 회귀 테스트를 추가했습니다. 실제 Android·외부 명세는 미검증입니다.
