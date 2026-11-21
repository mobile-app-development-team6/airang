# 초대 미리보기와 보호자 프로필

로그인 후 `POST /api/v1/invites/preview`에 `{token}`을 보내면 `{familyId,familyName,role,expiresAt,alreadyMember}`를 받습니다. 초대 토큰은 body로만 전달하고 URL·로그·평문 영구 저장에 넣지 않습니다. 미리보기는 가입하거나 토큰을 소모하지 않으며 분당 10회 제한과 no-store가 적용됩니다. 화면에서 가족과 역할을 확인한 후 `POST /invites/accept`를 호출합니다. 수락은 트랜잭션에서 취소·사용·만료·인원 제한을 재검증합니다.

owner가 초대 생성 시 `{idempotencyKey,role:"member"|"owner"}`를 전달합니다. 생략은 기존처럼 member입니다. owner 초대는 실제 가족 관리 권한을 부여하므로 발급 화면에서 명시적으로 선택합니다. 이미 구성원인 사용자의 권한은 초대 수락으로 변경하지 않습니다. 초대 토큰은 발급 시에만 확인할 수 있습니다.

관리자는 `GET /families/{familyId}/invites?limit=20&cursor=...`와 `GET /families/{familyId}/invites/{inviteId}`로 서버 상태를 복원합니다. 목록은 만료 시각·UUID 내림차순이며 `{items,nextCursor}`입니다. 각 항목은 `{id,role,state,expiresAt,usedAt,revokedAt}`이고 `state`는 `active|used|expired|revoked`입니다. 모두 `Cache-Control: private, no-store`이며 일반 구성원은 403, 다른 가족 사용자는 404입니다. 원문·해시·수락자 개인정보는 재노출하지 않습니다. 다른 기기에서 수락하면 즉시 used가 됩니다. 사용된 초대는 이후 취소해도 used 이력을 유지합니다.

발급 직후에만 token을 복사·공유하고, 재시작 후에는 서버 목록으로 상태를 표시합니다. 토큰을 잃은 active 초대는 `DELETE /families/{familyId}/invites/{inviteId}`로 취소한 뒤 **새 UUID idempotencyKey**로 POST합니다. used/expired 초대도 새 키로 발급합니다. 같은 키 재요청은 409 `INVITE_ALREADY_CREATED`이며 기존 토큰은 반환하지 않습니다. expiresAt은 ISO 8601 시각으로 제공하므로 화면에서는 Asia/Seoul로 변환하고 서버 상태를 최종 기준으로 사용하세요.

`GET/PATCH /users/me/profile`은 `{id,email,displayName,addressAs,neighborhood}`를 제공합니다. PATCH는 변경할 필드만 최소 하나 전달합니다. 호칭은 20자, 동네는 80자 이내이며 빈 문자열로 해제합니다. null은 거부합니다. 기존 `/users/me` 응답과 PATCH는 호환됩니다. 호칭은 가족 관리 권한과 별개이며 가족 목록·공개 후기에는 자동 노출하지 않습니다.

Android 실제 서버 모드는 초대 확인 → 가족명·권한 확인 → 별도 참여 버튼을 사용하며 관리자 초대와 호칭·동네 편집을 서버에 저장합니다.
