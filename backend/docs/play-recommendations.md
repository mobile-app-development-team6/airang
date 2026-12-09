# BE-11 맞춤 놀이 추천

POST `/api/v1/families/:familyId/play-recommendations`는 `{childId,minutes,idempotencyKey,mood?,space?,materials?,variation?}`를 받습니다. Bearer·가족 소속·같은 가족의 활성 아이를 서버에서 검증합니다. 연령은 DB 생일과 한국 날짜로 계산하며 클라이언트 age/userId 입력은 거부합니다.

minutes는 1~240, mood는 보통/활발/차분(기본 보통), space는 실내/실외(기본 실내), variation은 0~10000(기본0)입니다. materials가 없으면 가족의 활성·보유 준비물을 DB에서 읽고, 제공하면 최대50개의 문자열(각80자)로 이번 조건을 선택합니다. 이는 준비물 DB나 권한을 변경하지 않습니다. POST는 IP당 60초30회로 제한합니다.

규칙 기반 v1은 게시된 놀이 중 연령·시간·공간·준비물 조건에 맞는 최대500개 후보를 조회합니다. 최근7일 같은 아이의 추천 빈도와 mood 일치도를 점수에 반영하고 variation으로 동점 순서를 바꿉니다. 카테고리 중복을 줄여 최대3개를 반환합니다. 근거 코드는 AGE_MATCH/TIME_MATCH/MATERIALS_AVAILABLE 및 MOOD_MATCH입니다. 의학적 발달 평가나 AI 추천 품질을 의미하지 않습니다. BE-12에서 실제 최근 활동 빈도×10 및 아쉬워요 반응×5를 연결했고 삭제 기록은 제외합니다.

응답은 `{id,method:"rule-based-v1",conditions,createdAt,items}`입니다. 추천과 항목·점수·근거를 DB에 저장하고 GET `/families/:familyId/play-recommendations/:id`로 조회합니다. 같은 사용자/가족/키의 동일 요청은 기존 ID를 반환하며 서버 준비물 상태가 바뀌어도 중복 생성하지 않습니다. 키의 다른 payload는 409입니다. 과거 결과의 콘텐츠가 미게시로 바뀌면 조회에서도 제외합니다. 조건에 맞지 않으면 실제 빈 items를 저장·반환하며 가짜 추천으로 바꾸지 않습니다. GET `/api/v1/plays/:id`는 게시 놀이 상세를 제공합니다.

Migration `PlayRecommendations1794480700000`은 추천·추천 항목, 아이-가족 복합 FK·콘텐츠 FK·멱등 unique·이력 인덱스를 추가합니다. 개발 시드에는 상태·공간·카테고리를 추가했습니다. 기존 DB에서 시드는 편집을 덮어쓰지 않으므로 새 필드가 없는 예제는 실내/보통 기본 정책으로 처리합니다.

직접 Figma 접근은 실패했습니다. 대신 기존 `android/docs/play-record.md`와 `domain/Models.kt`·MockRepository에서 PL-01~03, 시간·상태·공간·준비물, 반응 및 추천 정책을 확인했습니다. 화면 매핑은 PL-01 `156:680`, PL-02 `156:780`, PL-03 `156:852`이며 이 매핑은 Android 문서 근거입니다. Android Mock의 slug ID(cups 등)와 backend UUID는 바로 호환되지 않아 Real repository 연결 시 명시적인 매핑이 필요합니다. Android 파일은 수정하지 않았습니다.

Node24.22.3·PostgreSQL17에서 전체 Jest HTTP39(추천4 추가), migration 전체 up/down/up 통합, typecheck/build/lint 통과. 서버 연령·보유 준비물·mood 순위·시간/공간/직접 재료 필터·빈 결과·근거/DB 저장·동시 중복·키 충돌·가족 격리·위조 age/userId·null/범위 입력을 검증했습니다. 실제 앱 네트워크 연결과 사용자 추천 품질은 미검증입니다.
