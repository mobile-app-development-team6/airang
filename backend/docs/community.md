# 공개 후기와 커뮤니티

`PUBLIC_SHARING_ENABLED=false`가 기본입니다. 아동 개인정보 공개·신고 처리·보관 정책 승인 전에는 공개 게시/열람 기능을 활성화하지 않습니다. 테스트는 명시적으로 opt-in합니다. 서버 설정만 이를 바꿀 수 있고 API 입력으로 활성화할 수 없습니다.

BE-22는 가족 활동과 별도 `public_reviews`, `public_review_images` 스키마를 만듭니다. 가족/아이/작성자/원본 ID는 내부 권한 검사에만 쓰며 공개 DTO에 복사하지 않습니다. 공개 문안은 title/body, 동 단위 neighborhood, coarse ageBand(0-2/3-5/6-8/9+), 일반 별칭 `나들이 이웃`으로 제한합니다. 원본 아이 이름·생일·정확한 연령·사용자 실명·원본 사진 URL을 자동 복사하지 않습니다.

`GET /api/v1/families/:familyId/review-policy`는 현재 구성원만 정책 상태를 조회합니다. `GET /api/v1/reviews/:id/preview`는 현재 가족에 속한 작성자만 조회합니다. 가족 owner도 다른 작성자의 초안을 조회/게시할 수 없습니다. 공개 미리보기의 필드를 명시적으로 구성하며 DB row 전체를 반환하지 않습니다.

DB는 published 상태의 작성자·유효 원본·게시 동의/시각을 요구하고 원본별 활성 후기 중복을 막습니다. 원본 활동 삭제(soft/hard), 사용자 삭제, 원본 미디어 삭제/접근 철회는 트리거로 연결 후기를 withdrawn으로 바꾸고 문안을 제거하며 이미지 삭제 대기 상태를 만듭니다. 가족 원본은 후기 작업으로 변경/삭제하지 않습니다. 후속 기능에서 게시·공개 조회·미디어 및 운영 권한을 추가합니다.

BE-23: `POST /api/v1/families/:familyId/review-drafts`는 본인이 작성한 outing 활동만 받습니다. activityId, 직접 작성한 title/body, 단일 동/읍/면/구/군 이름 neighborhood, 선택한 photoMediaIds(최대5), idempotencyKey를 전달합니다. 아이 연령대는 활동 시점의 서버 스냅샷에서 계산하며 client ageBand/userId는 거부합니다. 원본 메모·아이/가족 이름을 자동 공개하지 않습니다. 원본에 연결되어 있고 본인이 업로드한 이미지에만 게시 권한이 있습니다.

미리보기는 실제 공개 문안과 선택 이미지 개수를 반환합니다. 사진 미리보기는 클라이언트가 이미 선택한 이미지 또는 인증된 private media API를 사용하고 공개 문안 payload에 원본 URL을 넣지 않습니다. `POST /api/v1/reviews/:id/publish`는 현재 version과 consent:true를 요구하며 사진이 있으면 imageConsent:true도 필요합니다. 식별 가능한 모든 사람의 사진 공개 권한은 사용자가 명시적으로 확인해야 합니다. 게시 때 별도 무작위 파일 키로 WebP를 다시 인코딩하여 원본과 분리합니다. 반복/동시 게시는 복사본을 추가로 생성하지 않습니다.

게시 전 알려진 아이/사용자/가족 이름, 전화·이메일·링크·정확한 생일/연령·좌표·상세 주소·HTML을 거부합니다. 이 검사는 완전한 개인정보 검출기가 아닙니다. 다른 사람의 이름, 이미지 속 얼굴·글자 등을 자동 비식별화한다고 보장하지 않습니다. 따라서 정책 승인 전 공개 기본 비활성 원칙을 유지합니다. 외부 장소 제공자가 없어도 직접 저장한 나들이로 게시 흐름을 검증할 수 있습니다.

BE-24: 익명 `GET /api/v1/public/reviews`는 neighborhood/ageBand 필터와 limit(20, 최대100)/cursor를 받습니다. publishedAt과 UUID 복합 커서로 같은 millisecond의 게시물도 중복 없이 순회합니다. `GET /api/v1/public/reviews/:id`, `GET /api/v1/public/review-images/:id`는 published·현재 가족 소속 작성자·살아 있는 원본·ready 원본 이미지 여부를 다시 검사합니다. 초안/숨김/철회/삭제는 404, 전역 공개 비활성은 503입니다. 공개 사진 ID와 URL은 원본 ID/파일 키와 다릅니다. 모든 공개 응답은 no-store이며 사진은 image/webp, nosniff입니다. 가족에서 나간 작성자의 후기도 DB 트리거로 철회합니다. 이미 다운로드한 데이터까지 회수할 수는 없습니다.

BE-25: 인증된 다른 사용자는 `PUT /api/v1/reviews/:id/helpful`(204), `DELETE .../helpful`(204)로 도움 표시를 설정/해제합니다. DB 복합 PK로 중복을 막고 공개 응답의 helpfulCount는 실제 행 수입니다. 본인 후기 표시는 403입니다. 비공개 상태에는 새 표시를 할 수 없지만 자신의 표시 해제는 가능합니다.

`GET /api/v1/reviews/:id/helpful`은 Bearer 인증 후 `{reviewId,helpful,helpfulCount}`를 반환합니다. `helpful`은 로그인 사용자 개인의 선택이고 `helpfulCount`는 공개 총수입니다. 재로그인·다른 기기에서도 선택을 다시 읽을 수 있으며 `Cache-Control: private, no-store`입니다. 공개 피드 응답에는 개인 선택을 넣지 않습니다. PUT/DELETE 후 이 경로를 재조회해 선택과 총수를 동기화하세요. 숨김·철회·삭제 후기는 404, 공개 공유 비활성 서버는 503입니다. 표시 해제 DELETE는 기존처럼 공유 비활성 상태에서도 가능합니다.

작성자는 `PATCH /api/v1/reviews/:id`에 version/title/body/neighborhood/consent:true로 문안을 수정합니다. 공개 문안 검사를 반복하고 현재 version만 허용합니다. 숨김·철회·삭제 상태는 수정할 수 없습니다. 사진 선택은 변경하지 않으며 새 선택이 필요하면 기존 후기를 삭제한 후 새 공개 동의 흐름을 사용합니다. `DELETE /api/v1/reviews/:id?version=N`은 공개 내용만 삭제하며 재전송은 안전합니다. `GET /api/v1/users/me/reviews`는 작성자의 현재 가족 내 후기만 커서로 조회합니다. 원본 활동과 업로드 파일은 보존합니다.

BE-26: 인증된 사용자는 `POST /api/v1/reviews/:id/reports`에 reason(spam/privacy/abuse/unsafe/other), details(500자)를 전달합니다. 작성자 본인 신고는 거부하며 사용자별 동일 후기는 한 번만 신고할 수 있습니다. 같은 내용은 원래 신고 ID를 반환하고 다른 중복 내용은 409입니다. 신고자/내용은 공개 DTO에 포함하지 않습니다. 다수 신고 자동 숨김 기준은 정책 미확정이므로 구현하지 않고 운영자의 명시적 판단만 반영합니다.

운영자는 DB의 community_admins로 검증합니다. API/클라이언트 role 입력으로 부여할 수 없습니다. 담당자가 자격 있는 DB에서 빌드 후 `node dist/community/admin-role.js grant|revoke USER_UUID`로 관리하는 CLI를 제공하지만 이번 실행에서는 실제 계정에 운영자 권한을 부여하지 않았습니다. 테스트 schema에서만 fixture SQL을 사용했습니다.

운영 전용 API는 `GET /api/v1/admin/reports`(state/limit/cursor), `PATCH /admin/reports/:id`(state:resolved/dismissed,version,note), `PATCH /admin/reviews/:id/moderation`(action:hide/restore,version,reason), `GET /admin/reviews/:id/moderation-events`(limit/cursor)입니다. 감사 이력을 같은 트랜잭션에 기록합니다. 숨김은 공개 접근만 차단하여 유효한 원본의 복구가 가능하고, 원본/동의 철회나 삭제는 복구할 수 없습니다. 일반 작성자 수정으로 숨김을 해제할 수 없습니다.

BE-27: 공개 이미지가 철회/삭제되거나 후기·가족이 cascade 삭제되면 FK 없는 `public_media_deletions` 큐에 파일 키를 먼저 남깁니다. DB row가 사라져도 실제 파일 정리를 계속할 수 있습니다. `npm run cleanup:public-media`는 5분 lease/SKIP LOCKED로 최대 100개 파일을 처리하고 미완료가 있으면 exit code 2입니다. 폴더가 파일 자리를 차지하는 실제 unlink 오류를 포함하여 실패·재시도를 검증합니다. 실패는 FILE_DELETE_FAILED로 남기며 공개 접근은 계속 404입니다.

작성자 후기 삭제 API는 파일 정리도 즉시 시도합니다. 파일 오류는 503 PUBLIC_MEDIA_DELETE_PENDING이며 같은 DELETE로 재시도할 수 있습니다. 원본 활동/미디어 삭제·가족 탈퇴 같은 간접 철회는 접근을 즉시 막고 trusted worker로 물리 정리합니다. 계정 탈퇴 작업은 해당 계정/단독 가족의 공개 파일 키도 보관하고 모두 삭제한 뒤에만 completed가 됩니다. 외부 목소리 삭제는 별도 실패 상태를 유지합니다. 후기 작성자 FK는 사용자 제거 전에 익명화하여 연쇄 트리거 중 유효하지 않은 사용자 참조가 생기지 않도록 합니다. 탈퇴한 신고자의 details/해결 메모와 관련 감사 상세도 지웁니다.

공개 사본은 가족별 100MiB·500개 파일, 활성 후기(초안/공개/숨김)는 가족별 100개로 제한합니다. 삭제 대기 파일도 정리되기 전에는 용량에 포함합니다. 원본 100MiB 미디어 한도와 별도입니다. 강제 프로세스 종료가 파일 쓰기와 DB commit 사이에 발생하면 DB에 없는 고아 파일이 생길 수 있다는 로컬 저장소 제한은 남습니다. 이를 실제 운영 저장소의 수명/보관 정책이 해결했다고 주장하지 않습니다. 공개 승인 전 얼굴·다른 사람의 개인정보·신고 보관 정책과 실제 저장소 운영 방안을 확정해야 합니다.
