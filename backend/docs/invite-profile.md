# 초대 미리보기와 보호자 프로필

로그인 후 `POST /api/v1/invites/preview`에 `{token}`을 보내면 `{familyId,familyName,role,expiresAt,alreadyMember}`를 받습니다. 초대 토큰은 body로만 전달하고 URL·로그·평문 영구 저장에 넣지 않습니다. 미리보기는 가입하거나 토큰을 소모하지 않으며 분당 10회 제한과 no-store가 적용됩니다. 화면에서 가족과 역할을 확인한 후 `POST /invites/accept`를 호출합니다. 수락은 트랜잭션에서 취소·사용·만료·인원 제한을 재검증합니다.

owner가 초대 생성 시 `{idempotencyKey,role:"member"|"owner"}`를 전달합니다. 생략은 기존처럼 member입니다. owner 초대는 실제 가족 관리 권한을 부여하므로 발급 화면에서 명시적으로 선택합니다. 이미 구성원인 사용자의 권한은 초대 수락으로 변경하지 않습니다. 초대 토큰은 발급 시에만 확인할 수 있습니다.

`GET/PATCH /users/me/profile`은 `{id,email,displayName,addressAs,neighborhood}`를 제공합니다. PATCH는 변경할 필드만 최소 하나 전달합니다. 호칭은 20자, 동네는 80자 이내이며 빈 문자열로 해제합니다. null은 거부합니다. 기존 `/users/me` 응답과 PATCH는 호환됩니다. 호칭은 가족 관리 권한과 별개이며 가족 목록·공개 후기에는 자동 노출하지 않습니다.

Android 실제 서버 모드는 초대 확인 → 가족명·권한 확인 → 별도 참여 버튼을 사용하며 관리자 초대와 호칭·동네 편집을 서버에 저장합니다.
