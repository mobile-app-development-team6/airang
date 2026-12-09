# Swagger로 프런트엔드 연동하기

- 배포 문서: https://airang-backend-7m7p.onrender.com/api/docs
- OpenAPI JSON: https://airang-backend-7m7p.onrender.com/api/docs-json
- API 기준 경로: `/api/v1`

API를 펼치면 한국어 설명과 인증 필요 여부, 경로·쿼리·헤더 입력값, 요청 body 예시, 성공·오류 응답 예시와 Schema를 볼 수 있습니다. `Try it out`의 요청은 실제 DB에 반영됩니다. 예시 UUID는 생성·조회 응답에서 받은 실제 ID로 교체합니다.

1. 회원가입 또는 로그인 응답의 `accessToken`을 `Authorize`에 입력합니다. `Bearer ` 접두사는 직접 붙이지 않습니다. 토큰은 JWT가 아니며 900초간 유효합니다. 갱신 시 반환된 access/refresh 토큰을 모두 교체합니다.
2. 가족을 생성하거나 목록에서 `familyId`를 얻고, 아이를 등록하여 `childId`를 얻습니다.
3. 파일은 multipart의 `file` 선택 버튼으로 업로드합니다. 반환된 미디어 `id`를 활동 사진·음성·녹음 요청에 연결합니다. 다운로드 응답은 WebP/WAV 바이너리입니다.
4. `version`이 필요한 수정·삭제에는 최신 조회의 버전을 보냅니다. `409`이면 재조회합니다. `idempotencyKey`는 같은 작업 재시도에만 재사용합니다.
5. `nextCursor`가 `null`이면 마지막 페이지입니다. 반환된 cursor를 변경하지 않고 다음 요청에 전달합니다.

응답 body가 없는 `204`는 JSON으로 파싱하지 않습니다. `202`는 처리 완료가 아닌 접수·현재 상태입니다. 오류 body는 `{statusCode, code, message}`이며 `message`는 문자열 또는 검증 오류 배열입니다.

동화 음성은 동화 상세의 역할 조회 → 가족 배역 배정 → `voice` WAV 업로드 → 본인 음성 등록·동의 → `ready` 확인 → 합성 작업 생성 → 상태 조회 순서입니다. `audioReady=true`일 때 재생하며 `simulated=true`는 실제 음성이 아닙니다. AI와 공개 후기 기능 활성 여부는 문서 상단의 **이 서버의 설정**을 확인합니다.

장소의 미확인 연령·시간·요금·좌표는 `null`일 수 있습니다. `details.location=null`이면 지도 핀을 만들지 않습니다. 예약·입장 조건과 운영 확인 범위는 별도로 표시하며 자동 추천 보류 장소의 빈 추천 결과는 `emptyReason`을 확인합니다.

## 문서 유지·검증

요청 필드의 기본 스키마는 DTO의 Swagger 데코레이터에서 생성합니다. 기본값을 가진 필드에도 명시적 TypeScript 타입을 붙여 `object`로 잘못 추론되지 않게 합니다. DTO의 검증 규칙 변경 시 `src/openapi/requests.ts`의 설명·예시·제약도 함께 확인합니다.

SQL 조회와 AI 어댑터 응답은 반환 타입을 자동 추론할 수 없으므로 `src/openapi/schemas.ts`에 실제 JSON 계약을 명시합니다. API별 요약·동작·응답 모델·주요 오류는 `src/openapi/operations.ts`의 **컨트롤러 operationId**에 연결합니다. `src/openapi/document.ts`가 이를 생성된 OpenAPI 문서에 적용합니다. 새로운 operation의 계약이 빠지면 문서 생성과 테스트가 실패합니다.

`test/openapi.api-test.mjs`는 등록된 모든 API의 문서·참조·예시와 DTO 검증을 확인하고, 로컬 PostgreSQL에서 실행한 실제 HTTP 응답을 명세와 비교합니다. 준비된 로컬 `_test` DB에 대해 다음과 같이 실행합니다. 배포 DB를 테스트에 사용하지 않습니다.

```powershell
$env:TEST_DATABASE_URL='postgresql://airang:local-test-only@127.0.0.1:55432/airang_test'
npm run test:api -- test/openapi.api-test.mjs
```
