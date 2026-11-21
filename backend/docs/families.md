# BE-06 가족·초대·역할

모든 endpoint는 `/api/v1` prefix와 Bearer 인증을 사용합니다. 가족 소속은 항상 DB에서 조회하며 요청의 userId·role을 권한 증거로 사용하지 않습니다. 외부 상세 명세를 읽지 못했으므로 현재 정책은 사용자 요구사항을 근거로 한 구현안입니다.

| Method | 경로 | 입력·동작 |
| --- | --- | --- |
| POST | `/families` | `{name,idempotencyKey:UUID}`. 본인을 owner로 생성, 동일 키·내용은 같은 가족 반환 |
| GET | `/families` | 본인 소속 가족의 id·이름·역할 |
| GET | `/families/:familyId` | 소속 가족 상세 및 멤버의 ID·표시 이름·역할 |
| POST | `/families/:familyId/invites` | owner만 `{idempotencyKey:UUID, role?: "owner"\|"member"}`로 초대 생성(기본 member), 토큰은 최초 응답에만 제공 |
| DELETE | `/families/:familyId/invites/:inviteId` | owner만 초대 취소, 204 |
| POST | `/invites/accept` | `{token}`으로 수락, 200 |
| PATCH | `/families/:familyId/members/:userId` | owner만 `{role:"owner"\|"member"}` 변경, 204 |
| DELETE | `/families/:familyId/members/:userId` | owner가 멤버 제거, 또는 본인이 스스로 나가기(`userId`가 본인), 204 |

초대는 암호학적 난수 32바이트이며 DB에는 SHA-256 hash만 저장합니다. 만료는 48시간, 새 멤버는 초대에 지정한 역할(기본 member, owner 초대 가능)로 참여하며, 가족당 최대 20명입니다. 같은 초대 생성 키 재요청은 409 `INVITE_ALREADY_CREATED`로 거부하며 추가 초대를 만들지 않습니다. 토큰은 DB에서 재조회할 수 없으므로 응답을 분실하면 별도 키로 새 초대를 생성하고 기존 초대를 취소해야 합니다.

수락한 사용자 자신의 수락 재시도는 실제 소속이 유지된 경우에만 성공하며 다른 사용자가 같은 초대를 사용하면 409입니다. 만료·취소된 초대는 가입할 수 없습니다. 가족 row를 먼저 잠근 뒤 초대를 잠가 역할 변경·인원 제한·동시 수락을 직렬화합니다. 마지막 owner는 강등·제거할 수 없습니다. 다른 멤버를 owner로 승격한 다음 기존 owner를 제거할 수 있습니다. 원래 생성자가 제거된 뒤 과거 가족 생성 키를 재사용해 owner로 되돌아가는 동작은 금지합니다.

초대는 발급한 사람의 권한으로 만든 것이므로, 그 사람이 owner인 동안에만 유효합니다. owner가 제거되거나 스스로 나가거나 member로 내려가면 그 사람이 발급한 미사용 초대를 모두 취소합니다. 미리보기와 수락도 발급자가 여전히 owner인지 다시 확인하므로, 이 규칙이 생기기 전에 남은 초대로도 돌아올 수 없습니다(404). 제거된 owner가 미리 만들어 둔 owner 초대를 수락해 owner로 복귀하던 경로를 막기 위한 규칙입니다.

owner가 아닌 구성원도 `DELETE /families/:familyId/members/{본인 ID}`로 가족을 나갈 수 있습니다. 다른 구성원을 제거하는 것은 여전히 owner만 가능하고(403 `OWNER_REQUIRED`), 마지막 owner는 나갈 수 없습니다(409 `LAST_OWNER`).

구성원이 제거되거나 나가면 같은 트랜잭션에서 다음을 처리합니다. 목소리 프로필은 trigger가 `deletion_pending`으로 바꿉니다. 그 사람이 읽은 문장 녹음(`story_recordings`)은 삭제 처리하고, 문장 녹음과 목소리 등록에 쓴 파일(`purpose`가 `recording`·`voice`)은 `deleting`으로 바꿔 즉시 읽을 수 없게 합니다. 실제 파일은 hosted cleanup이나 `npm run cleanup:media`가 지웁니다. 활동 기록과 사진은 가족의 공동 기록으로 남습니다. 나간 사람은 가족 자료를 볼 수 없지만, 본인이 올린 파일(`DELETE /media/:id`)과 본인 문장 녹음(`DELETE /story-recordings/:id`)은 계속 삭제할 수 있습니다.

가족·멤버·초대 FK와 unique constraint는 `Families1794480200000` migration으로 관리합니다. 타 가족·존재하지 않는 가족은 동일한 404를 반환하며 member의 owner 작업은 403입니다. 가족 상세에는 이메일·비밀번호·토큰·초대 hash를 포함하지 않습니다. 가족 생성 재시도의 payload가 바뀌면 409이며 동시 동일 요청도 가족 하나만 저장합니다.

Node 24.22.3·PostgreSQL 17에서 인증 11개 및 가족 5개 Jest HTTP 테스트, migration 전체 up/down/up·FK 통합, health E2E, typecheck/build/lint를 통과했습니다. 상세 Figma·Notion 명세와 실제 Android 연결은 미검증입니다.
