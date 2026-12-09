# Google 브라우저 로그인·Android App Links (#209)

기기 설정에 Google 계정을 추가하지 않고 외부 브라우저에서 Google 인증을 완료합니다. Google 인증 화면·계정 선택은 사용자에게 맡기고, WebView나 앱 내 비밀번호 수집을 사용하지 않습니다. backend 구현은 기존 Google 사용자 조회·가입 정책·AIRANG 세션 발급을 재사용합니다. 기존 ID token API도 유지합니다.

이 문서는 `feature/209-google-browser-login`의 구현 계약입니다. 실제 활성 여부는 배포 서버 `GET /api/v1/auth/options`의 `googleBrowserEnabled`로 확인합니다. 코드 구현과 실제 OAuth 클라이언트 설정·Android 자동 복귀 검증 완료는 구분합니다.

## 고정 경로

| 용도 | 프로덕션 주소 |
| --- | --- |
| 앱이 인증 시작 | `POST https://airang-backend-7m7p.onrender.com/api/v1/auth/google/browser/start` |
| Google → 서버 콜백 | `https://airang-backend-7m7p.onrender.com/api/v1/auth/google/browser/callback` |
| 서버 → Android 앱 복귀 | `https://airang-backend-7m7p.onrender.com/auth/google/return` |
| 앱이 AIRANG 코드 교환 | `POST https://airang-backend-7m7p.onrender.com/api/v1/auth/google/browser/exchange` |
| Android 도메인 연결 | `https://airang-backend-7m7p.onrender.com/.well-known/assetlinks.json` |

Google Cloud의 승인된 리디렉션 URI에는 **서버 콜백만** 등록합니다. `/auth/google/return`은 Android가 여는 경로이며 Google 콜백으로 등록하지 않습니다. 서버 설정의 두 URL은 같은 HTTPS origin에 있어야 하고 고정 경로·기본 HTTPS 포트만 허용합니다. 요청 body로 redirect URL·host·client ID를 선택할 수 없습니다.

## 1. 로그인 옵션

`GET /api/v1/auth/options`에 `googleBrowserEnabled: boolean`이 추가됩니다.

- `googleEnabled`: 기존 Google ID token 검증 API 설정 여부.
- `googleBrowserEnabled`: Web client ID/secret·서버 콜백·HTTPS 앱 복귀·Android 서명 지문이 모두 설정된 브라우저 흐름 여부.
- `registrationEnabled`, `policies`: 기존 정책 그대로. 수업용 무약관 가입도 유지합니다. 공개 모드에서 새 가입만 막혀도 기존 Google 사용자의 로그인은 가능합니다.
- Android 브라우저 로그인 버튼은 **googleBrowserEnabled**를 사용합니다. `googleEnabled=true`만으로 브라우저 API 준비가 완료된 것은 아닙니다.

## 2. 인증 시작

앱이 암호학적 난수 `codeVerifier`(43~128자, RFC7636 unreserved 문자)를 생성하고, `BASE64URL(SHA256(ASCII(codeVerifier)))`를 패딩 없이 계산합니다. Android 현재 구현은 32바이트 난수를 BASE64URL로 인코딩한 43자 verifier를 사용합니다. 별도의 43자 BASE64URL 난수 `appState`도 생성해 해당 시도와 함께 보관합니다.

```http
POST /api/v1/auth/google/browser/start
Content-Type: application/json
```

```json
{
  "purpose": "login",
  "appState": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "codeChallenge": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  "codeChallengeMethod": "S256"
}
```

위 값은 형식 예시이며 실제로는 매번 난수를 생성합니다. `purpose` 기본값은 login, method 기본값은 S256입니다. `appState`, `codeChallenge`는 필수이며 둘 다 43자 BASE64URL 문자열입니다. plain 방식은 거절합니다.

응답 200:

```json
{
  "authorizationUrl": "https://accounts.google.com/o/oauth2/v2/auth?client_id=...&redirect_uri=...&response_type=code&scope=openid+email+profile&state=...&nonce=...&prompt=select_account",
  "expiresIn": 600
}
```

앱은 반환 URL을 외부 브라우저/Custom Tab으로 엽니다. **Google OAuth state·nonce는 서버가 별도로 생성**하며, 앱의 `appState`와 같은 값이 아닙니다. 로그인 목적은 비로그인 상태에서 호출합니다. Bearer를 함께 보내면 400 `GOOGLE_RESTART_REQUIRED`입니다. `link`·`delete` 목적은 현재 AIRANG Bearer 세션이 필수입니다.

PKCE는 **AIRANG의 최종 코드 교환**에 적용합니다. 앱의 codeChallenge를 Google 인증 URL에 그대로 전달하지 않습니다. Google authorization code는 서버의 confidential Web OAuth 클라이언트가 client secret과 고정 redirect URI로 교환하고, ID token의 Google 서명·issuer·audience·만료·검증된 이메일·nonce를 검사합니다. Google 토큰과 AIRANG 코드는 서로 다른 값입니다.

## 3. Google 콜백과 앱 복귀

서버는 OAuth state를 DB에서 한 번만 소비한 뒤 Google 코드 교환을 수행합니다. 유효한 시도의 취소·검증 실패는 원래 appState와 함께 고정 앱 복귀 주소로 전달합니다.

알 수 없는 state·기한 만료·재사용은 401이며 **앱으로 redirect하지 않습니다**(이 규칙은 그대로입니다). 2026-11-23(#217)에 바뀐 것은 응답의 모양뿐입니다. 이 주소는 앱이 아니라 사용자의 브라우저가 열기 때문에, 이전의 JSON 401 `GOOGLE_CHALLENGE_INVALID` 대신 사람이 읽을 수 있는 **HTTP 401 HTML 안내 페이지**를 보냅니다.

- 대상: state가 없거나 형식이 다른 경우, 기록에 없는 경우(위조, 또는 만료 뒤 정리됨), 만료된 시도, 이미 한 번 받은 state(뒤로 가기·새로고침·재전송). 모두 같은 페이지입니다.
- 페이지에는 "로그인을 완료하지 못했어요" 문구와 앱 복귀 주소(`/auth/google/return`, query 없음)로 가는 링크만 있습니다. 사용자가 링크를 누르면 앱이 열리고, 앱은 state가 없는 복귀 링크를 무시합니다. 서버가 appState나 오류 값을 앱으로 보내지는 않습니다.
- state·nonce·PKCE·한 번만 쓰는 규칙은 그대로이며, 이 경우들에서는 Google 코드를 교환하거나 AIRANG 코드를 발급하지 않습니다.
- 페이지는 요청 값·코드·계정 정보를 렌더링하지 않고 스크립트·폼·외부 리소스가 없으며 no-store·no-referrer·CSP를 적용합니다. 503 `GOOGLE_NOT_CONFIGURED`와 429는 이전처럼 JSON입니다.

성공 시 302 Location:

```text
https://airang-backend-7m7p.onrender.com/auth/google/return?state=<원래-appState>&code=<AIRANG-일회용-코드>
```

취소 시:

```text
https://airang-backend-7m7p.onrender.com/auth/google/return?state=<원래-appState>&error=access_denied
```

- query는 **state와 code 또는 state와 error의 두 개**뿐입니다. fragment는 사용하지 않습니다.
- `code`는 BASE64URL 43자, 최대 2분 유효하며 원래 인증 시도 10분 기한을 넘지 않습니다.
- Google ID/access/refresh token, AIRANG access/refresh token, 이메일·사용자 ID를 복귀 URL에 넣지 않습니다.
- 앱은 `state`가 자신이 시작한 pending `appState`와 일치하는지 먼저 확인합니다. 무관한 복귀 링크는 소비하지 않습니다.
- 서버 콜백은 Google 전용입니다. 앱이 직접 callback을 호출하거나 Google authorization code를 exchange에 보내지 않습니다.
- 앱 복귀 fallback HTML은 query·코드·계정 정보를 렌더링하지 않고 앱 링크 설정을 안내합니다. 외부 리소스·스크립트·폼이 없으며 no-store·no-referrer·CSP를 적용합니다. App Links 검증이 실패한 기기에서는 HTML만 보일 수 있으므로 실제 설치본 검증이 필요합니다.

콜백의 `error` 값:

| 값 | 의미 |
| --- | --- |
| `access_denied` | 사용자가 Google 인증을 취소/거절함. Android는 GOOGLE_CANCELLED로 표시 가능 |
| `login_required` | Google 로그인 재시작 필요 |
| `GOOGLE_TOKEN_INVALID` | ID token 검증 또는 nonce 불일치 |
| `GOOGLE_CHALLENGE_INVALID` | 시도 만료·완료 불가 |
| `GOOGLE_OAUTH_CONFIGURATION` | Google 코드 교환·검증 단계 실패. 서버 설정 확인 후 새 시도로 재시작 |
| `GOOGLE_CREDENTIAL_FAILED` | 기타 Google 오류. 원문 error_description은 앱으로 반사하지 않음 |

## 4. 앱의 로그인 완료

```http
POST /api/v1/auth/google/browser/exchange
Content-Type: application/json
```

```json
{
  "code": "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
  "codeVerifier": "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD"
}
```

서버는 verifier의 S256 결과를 시작 시 challenge와 비교하고, 행 잠금으로 코드 소비와 계정/세션 발급을 같은 트랜잭션에서 수행합니다. 동일 코드로 동시에 요청해도 한 요청만 성공합니다. login 목적은 Bearer를 보내지 않습니다.

응답 200은 기존 로그인과 같은 `TokenResponse`입니다.

```json
{
  "accessToken": "<AIRANG accessToken>",
  "refreshToken": "<AIRANG refreshToken>",
  "expiresIn": 900,
  "user": {
    "id": "11111111-1111-4111-8111-111111111111",
    "email": "parent@example.test",
    "displayName": "보호자"
  }
}
```

기존 Google subject는 원래 계정으로 로그인합니다. 새 계정은 현재 가입 정책을 확인하고 필요한 동의 이력을 기록합니다. 이메일이 같은 비밀번호 계정이 있으면 **409 GOOGLE_LINK_REQUIRED**이며 자동 병합하지 않습니다. 기존 계정에 이메일/비밀번호로 로그인한 뒤 연결합니다.

`400 POLICY_CONSENT_REQUIRED`라면 앱이 최신 `/auth/options`를 읽고 실제 동의를 받은 후, **동일 코드·verifier에 consents만 추가**해 기한 안에 재시도할 수 있습니다. 동의 부족 시 사용자 생성·세션 발급·코드 소비는 롤백됩니다. 코드가 이미 2분을 넘었다면 새 인증부터 시작합니다. 응답 유실로 성공 여부를 모르는 교환을 반복해 토큰을 재발급하지 않습니다. 재사용 오류가 나면 새 로그인을 시작합니다.

```json
{
  "code": "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
  "codeVerifier": "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
  "consents": [
    {"policyId": "terms", "version": "<현재 버전>", "accepted": true},
    {"policyId": "privacy", "version": "<현재 버전>", "accepted": true}
  ]
}
```

현재 무약관 수업 모드에서는 consents를 생략할 수 있습니다. 임의 약관 버전을 생성하지 않습니다.

## 5. Android 기존 연결·탈퇴 계약

현재 Android 코드가 purpose=link/delete도 같은 브라우저 경로를 사용하므로 함께 지원합니다. 두 목적 모두 시작과 exchange에서 **같은 사용자·같은 AIRANG 세션**이어야 합니다. 같은 계정으로 새 로그인한 다른 세션도 거절합니다.

exchange 응답:

```json
{"reauthToken":"<43자 일회용 증명>","expiresIn":120,"purpose":"link"}
```

| 목적 | 후속 요청 | 유지되는 검증 |
| --- | --- | --- |
| link | `POST /users/me/google`에 `{password,googleReauthToken}` | 기존 비밀번호·같은 이메일·Google 계정 중복 연결 금지 |
| delete | `DELETE /users/me`에 `{confirm:true,googleReauthToken}` | 원래 계정에 이미 연결된 Google subject, 기존 탈퇴·가족 소유권 규칙 |

재인증 증명은 최대2분·한 번만 사용합니다. link 증명을 delete에 쓰거나 다른 세션으로 쓸 수 없습니다. 로그아웃·만료된 세션은 사용할 수 없습니다. 기존 `{idToken,challengeId,password}` 연결과 기존 비밀번호/Google ID token 탈퇴 방식도 유지합니다. 새 googleReauthToken과 기존 idToken/challengeId를 섞지 않습니다. delete에서는 password와도 섞지 않습니다.

## 6. 오류 규격·앱 처리

오류 body는 기존 `{statusCode,code,message}`입니다. start/exchange는 각각 분당10회 제한이 있습니다.

| HTTP·code | 처리 |
| --- | --- |
| 400 INVALID_REQUEST | PKCE·appState 형식·지원하지 않는 필드/용도 점검 |
| 400 GOOGLE_RESTART_REQUIRED | 로그인 목적에 기존 Bearer를 보낸 경우 등. 올바른 계정 화면에서 새 시도 |
| 400 POLICY_CONSENT_REQUIRED | 현재 문서·버전 확인 후 동의 보완 재시도 가능 |
| 400 GOOGLE_EMAIL_MISMATCH | 계정 연결 시 현재 AIRANG 계정과 같은 Google 이메일 선택 |
| 400 REAUTH_REQUIRED | 새 증명과 기존 인증 방식을 혼합했거나 재인증 입력이 불완전 |
| 401 GOOGLE_PKCE_INVALID | 원래 verifier와 불일치. 다른 verifier를 추측하지 말고 새 로그인 |
| 401 GOOGLE_BROWSER_CODE_EXPIRED | 앱 복귀 코드 만료. 새 로그인 |
| 401 GOOGLE_BROWSER_CODE_USED | 이미 성공적으로 교환한 코드. 토큰 재전송/복구 API가 아니므로 새 로그인 |
| 401 GOOGLE_CHALLENGE_INVALID | 알 수 없는 코드·잘못된 시도/계정/세션·사용할 수 없는 재인증 증명 |
| 401 AUTH_REQUIRED / INVALID_TOKEN | link/delete의 원래 세션 필요. 재로그인 후 새 브라우저 시도 |
| 409 GOOGLE_LINK_REQUIRED | 동일 이메일 비밀번호 계정 로그인 후 명시적 연결 |
| 409 GOOGLE_ACCOUNT_CONFLICT | 연결 상태가 변경됨. 최신 상태에서 새 시도 |
| 503 POLICY_NOT_CONFIGURED | 공개 모드의 신규 가입 비활성. 기존 로그인은 유지 |
| 503 GOOGLE_NOT_CONFIGURED | 서버 브라우저 로그인 설정 미완료. 앱은 이메일 로그인 제공 |
| 429 RATE_LIMITED | 반복 시작/교환 중지 후 잠시 뒤 새 시도 |

새 exchange 오류 `GOOGLE_PKCE_INVALID`, `GOOGLE_BROWSER_CODE_EXPIRED`, `GOOGLE_BROWSER_CODE_USED`는 Android 공통 오류 문구에 추가하는 것이 좋습니다. 기존 복귀 파서는 code/error와 appState 검증 그대로 사용할 수 있습니다.

## 7. Google Cloud·Render 설정

서버 전용 값은 Git·APK·채팅에 넣지 않습니다. 작업용 `backend/.env.google-browser`는 Git·Docker에서 제외되어 있으며 배포 환경에 자동 반영되지 않습니다.

```dotenv
# 기존 GOOGLE_CLIENT_IDS의 Web client와 같은 ID 사용
GOOGLE_CLIENT_IDS=<Web OAuth client ID; 기존 다른 ID가 있으면 쉼표 목록 유지>
GOOGLE_BROWSER_CLIENT_ID=<같은 Web OAuth client ID>
GOOGLE_BROWSER_CLIENT_SECRET=<해당 Web OAuth client의 secret>
GOOGLE_BROWSER_CALLBACK_URL=https://airang-backend-7m7p.onrender.com/api/v1/auth/google/browser/callback
GOOGLE_BROWSER_RETURN_URL=https://airang-backend-7m7p.onrender.com/auth/google/return
GOOGLE_BROWSER_ANDROID_PACKAGE=com.airang.app
GOOGLE_BROWSER_ANDROID_SHA256=BE:D2:69:84:DE:6D:BE:F9:FA:6C:96:27:63:E2:D7:55:EE:8A:2B:2A:0E:B6:FA:A6:BF:8A:3F:8D:9B:BF:C4:6B
```

마지막 값은 사용자가 제공한 **realDebug QA 설치본**의 공개 인증서 지문입니다. 임의로 release/Play 지문으로 간주하지 않습니다. 여러 승인된 서명은 쉼표로 구분해 최대10개까지 설정할 수 있습니다. 실제 설치한 APK의 패키지와 인증서가 맞아야 합니다.

설정 순서:

1. 김대준 계정의 기존 Google Cloud 프로젝트 → Google Auth Platform → Clients → 기존 **Web application** OAuth 클라이언트를 엽니다. Android client의 secret을 찾거나 새 계정을 만들지 않습니다.
2. 해당 Web client의 승인된 리디렉션 URI에 위의 **서버 콜백 URL**을 정확히 등록합니다. 기존 URI를 삭제하지 않습니다. Google 앱이 테스트 모드면 사용할 Google 계정이 테스트 사용자에 포함되어야 합니다.
3. Web client ID와 해당 client secret을 Render 백엔드의 같은 이름 환경 변수에 등록합니다. 기존 GOOGLE_CLIENT_IDS 목록에 browser client ID도 포함합니다. client secret은 API 응답에 노출하지 않습니다.
4. 앱 복귀 URL·패키지·실제 서명 지문을 함께 등록합니다. `/.well-known/assetlinks.json`은 return URL과 지문이 설정되면 JSON을 제공하며, Google secret이 없더라도 도메인 연결 자체는 확인할 수 있습니다.
5. DB 마이그레이션 `1794482300000-google-browser`를 반영하고 새 코드를 배포합니다. 기존 Render 시작 스크립트는 마이그레이션을 실행합니다. 수동 seed는 필요 없습니다.
6. `/auth/options`의 `googleBrowserEnabled=true`, assetlinks의 패키지·SHA-256을 확인합니다. 서명 값만 설정되어도 OAuth 전체가 준비된 것은 아닙니다.

서버 설정이 비어 있으면 이메일 로그인·기존 Google ID token 기능을 유지하고 브라우저 기능만 꺼집니다. 잘못된 URL·다른 origin·유효하지 않은 client ID/인증서 형식은 설정 검증 오류로 발견합니다.

2026-11-22 설정 확인: 김대준 계정의 `airang-515208` 프로젝트, 기존 `AIRANG Backend` Web OAuth 클라이언트에 위 서버 콜백 URI를 등록하고 Google Cloud의 저장 완료를 확인했습니다. 기존 client secret은 Google Cloud에서 다시 조회할 수 없으므로 보관한 값을 서버 환경에 등록해야 합니다. 새 secret 생성·기존 secret 변경은 수행하지 않았습니다. QA 패키지와 서명 지문은 작업용 비공개 설정 파일에 반영했으며, Render 등록·새 코드 배포와 기기 자동 복귀 검증은 별도 완료가 필요합니다.

## 8. Android 자동 복귀 QA

현재 Android manifest는 `/auth/google/return`의 HTTPS App Link를 선언합니다. 앱은 이 호스트에 대한 검증을 통과해야 자동 복귀할 수 있습니다. 설치 후 필요한 경우 Android 담당자가 다음을 확인합니다.

```sh
adb shell pm verify-app-links --re-verify com.airang.app
adb shell pm get-app-links com.airang.app
```

- 시스템 Google 계정이 0개인 기기에서 Google 버튼 → 외부 브라우저 로그인 → 앱 자동 복귀 → AIRANG 세션 발급을 확인합니다.
- 기존 Google 회원, 신규 회원, 기존 이메일 계정 충돌, 취소, 만료, 링크 중복 수신·교환 재사용을 확인합니다.
- 브라우저를 닫은 뒤 재시작, 앱 프로세스 재생성 후 로그인 이어받기를 확인합니다.
- link/delete는 원래 계정·세션·확인 화면에서만 이어지며 화면 이탈·프로세스 종료 후 새 재인증이 필요한 Android 규칙을 유지합니다.
- Google 로그인 후에도 Android 시스템 계정 수가 증가하지 않는지 확인합니다.
- 실제 사용자 인증은 사용자가 직접 수행합니다. 코드·verifier·토큰·전체 callback URL을 스크린샷·로그·분석 도구에 수집하지 않습니다.

## 9. 보관·보안·검증 범위

OAuth state와 nonce, AIRANG handoff/reauth token 원문은 DB에 보관하지 않고 SHA-256 해시만 보관합니다. appState·PKCE challenge와 검증된 Google 최소 정보(subject/email/name)는 짧은 handoff 교환에 필요합니다. 성공 교환 시 attempt의 Google 정보를 즉시 비우고, 서버가 동작하는 동안 1분 주기로 만료 행·일시 정보를 정리합니다. start에서도 정리를 실행합니다. 만료·재사용 거절은 청소 주기와 관계없이 쿼리 시점에 적용됩니다. Render 휴면·DB 장애 중 물리 청소 시점까지 보장한다는 뜻은 아닙니다.

Google authorization code·client secret·ID/access/refresh token 및 AIRANG 토큰을 로그에 남기지 않습니다. Google 라이브러리 예외를 그대로 전달하지 않고 정규화합니다.

콜백 실패는 원인을 구분할 수 있게 로그에 남깁니다(2026-11-23, #217). 남기는 값은 용도(login/link/delete), 실패한 단계, Google의 `error` 식별자, HTTP 상태, 오류 클래스 이름, DB 오류 코드뿐이며, state·code·token·이메일·오류 문장은 남기지 않습니다.

```text
Google callback refused | reason=state-missing-or-malformed
Google callback refused | reason=state-unknown-expired-or-used
Google callback failed | purpose=login step=google error=interaction_required
Google code exchange failed | reason=none error=redirect_uri_mismatch http=400 type=GaxiosError code=400
Google callback failed | purpose=login step=exchange reason=GOOGLE_OAUTH_CONFIGURATION error=none http=none type=ServiceUnavailableException code=none
Google callback failed | purpose=login step=store reason=none error=none http=none type=QueryFailedError code=57014
```

`step`은 google(Google이 오류를 돌려줌)·exchange(코드 교환)·verify(ID token 검증)·nonce·store(DB 기록)입니다. 앱이 받는 오류 값은 바꾸지 않았으므로 DB 오류도 앱에는 여전히 `GOOGLE_OAUTH_CONFIGURATION`으로 보이며, 설정 문제인지 DB 문제인지는 로그의 `step`과 `type`으로 구분합니다. 사용자가 Google 화면에서 취소한 경우(`access_denied`)는 경고가 아닌 일반 로그입니다. 프록시/관측 도구에서 query 전체 수집도 피해야 합니다. App Links 인증서 파일은 공개 정보이며 사용자 토큰을 포함하지 않습니다.

격리 PostgreSQL과 가상 Google 공급자로 신규·기존 사용자, 정책 동의 롤백/보완, state/nonce/PKCE·만료·단회 소비·동시 요청, 목적·사용자·세션 혼동, 연결 비밀번호 검증·탈퇴 재인증, 안전한 fallback/assetlinks를 검증합니다. 실제 서명 검증은 Google 공식 라이브러리의 로컬 RSA 서명 테스트로 검사합니다. 실제 Google Cloud 설정과 서명된 Android 설치본 자동 복귀는 별도 실연동 QA가 필요합니다.

구현 검증 결과: typecheck·build 통과, unit 80개 통과, PostgreSQL API 회귀 테스트 46개 suite·280개 test 통과, Swagger 115개 API 계약 확인. lint는 오류 0개이며 기존 정렬 관련 경고 2개가 남아 있습니다.

공식 문서: [Google Web OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect), [Android App Links 검증](https://developer.android.com/training/app-links/verify-applinks).
