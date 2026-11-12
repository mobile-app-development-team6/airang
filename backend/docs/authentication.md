# BE-05 인증·사용자 API

외부 설계 문서는 접근하지 못했으므로 현재 구현은 이메일·비밀번호와 opaque Bearer 세션을 사용하는 로컬 API 계약입니다. Firebase·소셜 로그인 및 실제 Android 앱 연결을 완료했다는 의미가 아닙니다.

| Method | `/api/v1` 경로 | 동작 |
| --- | --- | --- |
| POST | `/auth/register` | `{email,password,displayName}`으로 사용자와 세션을 한 트랜잭션에서 생성, 201 |
| POST | `/auth/login` | `{email,password}` 검증 후 세션 발급, 200 |
| POST | `/auth/refresh` | `{refreshToken}` 검증·회전, 200 |
| POST | `/auth/logout` | Bearer access token의 세션 폐기, 204 |
| GET | `/users/me` | Bearer access token의 `{id,email,displayName}`, 200 |

등록·로그인·refresh 응답은 `{accessToken,refreshToken,expiresIn:900,user:{id,email,displayName}}`입니다. 이메일은 trim/lowercase 후 검증하며 비밀번호는 12~128자, 표시 이름은 trim 후 1~80자입니다. DTO에 정의하지 않은 userId·role 등의 입력은 400으로 거부합니다. 비밀번호 해시·DB 세션 hash는 응답하지 않습니다. Swagger에 실제 route와 Bearer 인증, write-only 비밀번호 schema를 기록했습니다.

비밀번호는 개별 난수 salt와 scrypt(N=131072,r=8,p=1,64-byte key,256MiB memory ceiling)로 해시합니다. 로그인에서 없는 이메일도 동일한 scrypt 연산을 수행하고 잘못된 비밀번호와 같은 공개 오류를 반환합니다. 등록 이메일 중복은 409 `EMAIL_EXISTS`이며 DB unique constraint가 동시 요청도 제한합니다.

access/refresh token은 각각 32바이트 암호학적 난수이고 DB에는 SHA-256 hash만 저장합니다. access는 15분, refresh는 최초 발급부터 최대 30일입니다. refresh 회전은 30일 절대 만료를 연장하지 않습니다. 매 요청에서 DB의 만료·폐기 상태를 확인하므로 로그아웃은 즉시 적용됩니다. HTTPS 전송과 Android의 안전한 토큰 저장은 실제 클라이언트 연동 때 필요합니다.

refresh는 DB row lock으로 직렬화합니다. 소비한 refresh hash의 이력을 보존하며 재사용을 감지하면 해당 세션을 폐기하고 401을 반환합니다. 폐기는 401을 던지기 전에 커밋됩니다. 동시 refresh 두 건은 하나만 회전하며 나머지가 replay로 판정되어 세션 전체를 폐기하므로 클라이언트도 refresh를 단일 실행으로 직렬화해야 합니다.

인증 controller는 IP·route별 60초에 20회 제한합니다. 현재 limiter 저장소는 프로세스 메모리이며 재시작·다중 프로세스에 걸친 전역 제한은 아닙니다. reverse proxy 신뢰 설정이나 공유 limiter 인프라는 이번 작업에서 구성하지 않았습니다. 모든 HTTP 오류는 `{statusCode,code,message}`로 반환하며 미처리 오류의 내부 내용·SQL·비밀값은 응답이나 기본 오류 로그로 내보내지 않습니다. 예: `INVALID_CREDENTIALS`, `AUTH_REQUIRED`, `EMAIL_EXISTS`, `INVALID_REQUEST`, `RATE_LIMITED`.

Migration `AuthSessions1794480100000`은 users FK가 있는 auth_sessions와 세션 FK가 있는 consumed_refresh_tokens를 생성합니다. 사용자 삭제 시 세션·회전 이력을 cascade합니다. 만료 세션·회전 이력 정리는 계정 데이터 정리(BE-19)와 연계해야 합니다. 운영 DB에는 적용하지 않았습니다.

## 로컬 검증

README 권장 Node 24를 사용해야 합니다. Node 22에서 NestJS 12의 ESM 패키지를 Jest가 로드하지 못하는 문제를 확인했고 시스템 설정을 바꾸지 않고 임시 Node 24.22.3으로 검증했습니다. 이는 [NestJS 마이그레이션 안내](https://docs.nestjs.com/migration-guide)의 Jest/ESM 요구사항과 일치합니다. Rate limit 구성은 [공식 Throttler 안내](https://docs.nestjs.com/security/rate-limiting)를 따릅니다.

`TEST_DATABASE_URL`은 loopback의 `_test`로 끝나는 DB를 명시해야 합니다. `npm run test:api`는 무작위 schema에서 migration 후 실제 Nest HTTP 요청으로 가입·정규화·비밀값 비노출·mass assignment·동시 중복 가입·위조 토큰·로그인 오류·회전·재사용·동시 refresh·만료·로그아웃·Swagger·429를 검증합니다. `npm run test:integration`은 migration up/down/up과 FK·cascade·unique·CHECK·rollback을 검증합니다. 기존 Vitest와 Jest AI 계약 테스트를 보존했습니다.
