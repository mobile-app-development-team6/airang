# Google 로그인·메일 재설정·약관 설정

서버와 Android 실제 모드의 연동 코드는 구현되어 있습니다. Google 로그인과 메일 재설정에는 각각 외부 설정이 필요합니다. 수업 프로젝트에서는 정식 약관 없이도 신규 가입할 수 있습니다. `GET /api/v1/auth/options`에서 실제 활성 여부를 확인합니다. AI와 공개 후기 설정은 변경하지 않습니다.

QA Q01: `AUTH_REQUIRE_POLICY_DOCUMENTS=false`(기본값)는 수업용 모드입니다. 기존 배포 설정을 유지해 `policies=[]`여도 가입을 허용합니다. 공개용으로 전환할 때에는 `AUTH_REQUIRE_POLICY_DOCUMENTS=true`를 명시합니다. 이 모드에서 문서가 비어 있으면 `registrationEnabled=false`이고 이메일·신규 Google 가입은 503 `POLICY_NOT_CONFIGURED`입니다. 기존 이메일 로그인·연결된 Google 로그인·토큰 갱신은 계속 동작합니다. 정식 문서가 모두 설정되면 같은 버전의 필수 동의를 검증하고 신규 가입을 허용합니다. 이 설정은 문서 승인이나 법적 적합성을 자동 판단하지 않습니다.

비밀번호는 **8~128자**입니다(2026-11-21 팀 결정, #192). 이메일 가입·로그인, Google 연결 시 기존 비밀번호 확인, 비밀번호 재설정, 비밀번호를 이용한 탈퇴 재인증에 적용됩니다. 서버 재설정 HTML의 입력 제한도 같습니다. Google 신규 계정에는 사용자가 입력할 비밀번호가 필요하지 않습니다. 별도 문자 조합 규칙은 추가하지 않았습니다. Android 입력 검사와 오류 문구도 8~128자로 맞춰야 합니다. 기존 비밀번호는 변경 없이 사용할 수 있으며, 서버 배포 완료 후 새 기준이 적용됩니다.

## 1. 정식 약관 문서 게시

NestJS가 `/legal/terms`와 `/legal/privacy`에 모바일용 검토 초안을 제공합니다. 두 페이지의 현재 버전은 `draft-2026-11-22`, 시행일은 **확정 전**입니다. 수업 프로젝트에서는 `AUTH_POLICY_DOCUMENTS`를 비워 두어도 `/auth/options`가 `registrationEnabled=true`, `policies=[]`를 반환하고 이메일·Google 신규 가입이 가능합니다. 이때 동의 UI는 표시되지 않으며 동의 기록도 생성하지 않습니다. 검토 초안을 동의 문서로 등록하지 않습니다. 정식 공개로 전환한다면 운영·법률 검토와 문서 버전별 보관이 먼저 필요합니다.

최종 문서를 승인하고 두 페이지의 초안 표시·TODO·버전·시행일을 갱신해 배포한 뒤 Render → `airang-backend` → Environment에서 `AUTH_POLICY_DOCUMENTS`를 **한 줄 JSON 배열**로 입력합니다. 아래 URL은 현재 배포 주소를 사용한 예시이며, `v1`은 실제 페이지에 표시한 확정 버전과 반드시 같아야 합니다. 현재 초안 버전 또는 페이지와 다른 버전을 설정하면 서버의 환경 검증이 실패합니다.

```json
[
  {"id":"terms","title":"이용약관","version":"v1","url":"https://airang-backend-7m7p.onrender.com/legal/terms","required":true},
  {"id":"privacy","title":"개인정보처리방침","version":"v1","url":"https://airang-backend-7m7p.onrender.com/legal/privacy","required":true}
]
```

Render 입력 예시(승인 후, **한 줄**):

```text
AUTH_POLICY_DOCUMENTS=[{"id":"terms","title":"이용약관","version":"v1","url":"https://airang-backend-7m7p.onrender.com/legal/terms","required":true},{"id":"privacy","title":"개인정보처리방침","version":"v1","url":"https://airang-backend-7m7p.onrender.com/legal/privacy","required":true}]
```

값의 `id`는 `terms`·`privacy`(선택적으로 `marketing`)만 허용하고 중복될 수 없습니다. 각 항목에 비어 있지 않은 `title`, 영문·숫자·점·밑줄·하이픈으로 된 `version`(1~80자), 쿼리·fragment·인증정보가 없는 공개 HTTPS `url`, boolean `required`가 필요합니다. 두 필수 문서는 `required:true`여야 합니다. 문서 내용을 변경할 때에는 URL을 버전별로 보존하거나 이전 동의 이력의 URL이 옛 내용을 계속 가리키는 방식으로 운영해야 합니다. 현재 고정 경로를 그대로 덮어쓰면 옛 버전의 내용을 재현할 수 없으므로, 운영 전에 버전별 보관 방식을 확정하세요.

선택 안내가 실제로 있다면 `id:"marketing",required:false` 문서를 추가할 수 있습니다. 사용하지 않는 동의 항목을 만들지 않습니다. 문서가 비어 있어도 신규 이메일/Google 가입은 허용되고 동의 기록은 만들지 않습니다. 문서가 설정되면 현재 문서의 필수 동의와 버전을 검증하며, 기존 계정의 로그인은 유지됩니다.

Android는 문서 URL·버전을 서버에서 받아 보여주고 실제 체크 상태를 보냅니다. 서버는 현재 문서와 필수 동의를 검증한 후 계정 생성과 같은 트랜잭션에 동의 여부·버전·문서 URL·서버 시각을 저장합니다. `GET/POST /users/me/consents`로 내 이력을 조회하거나 현재 문서의 동의를 추가 기록합니다. 선택 거절도 false로 보존하며 과거 이력을 덮어쓰지 않습니다. 이력은 요청이 아니라 결정을 기록합니다. 같은 문서·버전에 대해 가장 최근 기록과 같은 선택을 다시 보내면(응답을 받지 못한 재전송, 바꾸지 않고 누른 저장) 줄을 추가하지 않고, 선택이 바뀔 때만 추가합니다.

## 2. Google 설정

기기 Google 계정을 추가하지 않는 현재 Android의 브라우저 흐름은 [Google 브라우저 로그인·App Links 계약](google-browser-login.md)을 따릅니다. `/auth/options.googleBrowserEnabled`로 기능 준비 여부를 확인하며 Web client secret·서버 callback·HTTPS 앱 복귀·서명 지문 설정이 추가로 필요합니다. 아래 ID token 경로는 기존 클라이언트 호환용으로 유지됩니다.

1. 사용할 Google Cloud 프로젝트의 Google Auth Platform에서 앱 이름·지원 이메일·대상 사용자를 설정합니다. 테스트 모드라면 실제 테스트할 Google 계정을 테스트 사용자에 추가합니다.
2. Android OAuth client를 등록합니다. 실제 앱 package는 `com.airang.app`입니다. 로컬 디버그 서명과 배포 서명의 SHA-1 지문을 각각 등록합니다. Android Studio의 Gradle `:app:signingReport`에서 현재 지문을 확인할 수 있습니다. 키스토어 비밀번호·개인 키는 공유하지 않습니다.
3. 같은 프로젝트에 **Web application** OAuth client를 만듭니다. 이 ID를 Render의 `GOOGLE_CLIENT_IDS`에 넣습니다. 여러 web client를 허용해야 하는 경우 쉼표로 구분합니다. 서버는 ID token을 검증하는 방식이므로 client secret은 필요하지 않습니다.
4. Render를 재배포하고 `/auth/options`의 `googleEnabled=true`를 확인합니다. Android는 첫 web client ID를 서버에서 받아 Credential Manager에 사용하므로 ID를 APK에 하드코딩하지 않습니다.
5. 실제 Google 계정으로 로그인·취소·재로그인을 확인합니다. 기존 이메일 계정과 이메일이 같으면 먼저 이메일로 로그인하고 **내 프로필 → Google 계정 연결**에서 현재 비밀번호로 재확인합니다. 이메일 일치만으로 자동 병합하지 않습니다.

앱은 `/auth/google/challenges`에서 받은 nonce를 Google에 전달하고 `{idToken,challengeId}`를 서버에 보냅니다. 서버는 공식 Google Auth 라이브러리로 서명·issuer·audience·만료·검증된 이메일을 확인하고 DB의 5분짜리 nonce를 한 번 소비합니다. 최종 세션은 기존 AIRANG opaque access/refresh 토큰입니다. Google ID token을 앱 영구 저장소에 보관하지 않습니다.

Google 신규 계정에는 사용자가 아는 비밀번호가 없습니다. Android의 탈퇴는 새 Google 인증으로 확인합니다. 메일 재설정 기능을 활성화하면 해당 계정도 메일에서 비밀번호를 설정할 수 있습니다. 기존 비밀번호 계정의 탈퇴·비밀번호 재확인 흐름은 유지됩니다.

공식 문서: [Android Credential Manager](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation), [서버의 ID token 검증](https://developers.google.com/identity/sign-in/web/backend-auth). 현재 프로젝트 Kotlin과 호환되는 Google ID SDK 1.2.0을 사용합니다. 1.2.1은 Kotlin 2.4 metadata를 요구하므로 이번 범위에서 컴파일러를 함께 올리지 않습니다.

## 3. 비밀번호 재설정 메일 설정

Resend에서 사용할 발신 주소/도메인을 검증하고 발송용 API 키를 준비합니다. 기존에 소유한 도메인과 사용 가능한 요금제·발송 한도를 직접 확인합니다. 이 작업은 유료 플랜 구독이나 도메인 구매를 자동으로 수행하지 않습니다. 발신자 검증을 완료하지 못했다면 기능을 비활성 상태로 유지할 수 있습니다.

Render의 비공개 환경 변수에 다음을 넣고 재배포합니다.

```dotenv
MAIL_PROVIDER=resend
RESEND_API_KEY=<발송용 비밀 키>
MAIL_FROM=AIRANG <검증된-발신-주소>
PASSWORD_RESET_URL=https://airang-backend-7m7p.onrender.com/reset-password
```

비밀 키는 Git·이슈·PR·채팅에 넣지 않습니다. `/auth/options`의 `passwordResetEnabled=true`를 확인하고 본인 계정으로 실제 수신을 검증합니다. `/auth/password-reset/requests`는 이메일 유무·주소별 60초 재요청 제한·메일 전송 실패와 무관하게 같은 202 접수 안내를 반환합니다. 202는 발송 완료를 뜻하지 않습니다. 메일 전송은 응답과 분리되며 실패한 토큰은 폐기합니다. 전송 도중 서버가 종료되는 경우 메일이 도착하지 않을 수 있으므로 60초 이후 다시 요청합니다.

링크 토큰은 32바이트 난수이며 DB에는 SHA-256 해시만 저장합니다. 15분간 한 번만 사용할 수 있습니다. 링크는 `#token=...` fragment를 사용하여 웹 GET/접근 로그·Referrer에 토큰을 전달하지 않습니다. 페이지는 외부 스크립트·분석 도구 없이 토큰을 메모리에서 읽고 주소창에서 제거한 뒤 HTTPS POST로 저장합니다. 새 비밀번호 저장과 동시에 기존 세션을 모두 폐기합니다. 동시에 같은 토큰을 보내도 한 요청만 성공합니다.

기본 `MAIL_PROVIDER=disabled`에서는 메일을 발송하지 않고 재설정 API는 503을 반환합니다. 활성 모드에서 키·발신 주소·HTTPS 링크가 누락되면 서버 설정 검증이 실패합니다. SMTP나 다른 제공자를 연결할 경우 `ResetMailer` 어댑터를 교체하면 됩니다.

공식 메일 API: [Resend Send Email](https://resend.com/docs/api-reference/emails/send-email).

## 확인할 API

| API | 용도 |
|---|---|
| GET `/auth/options` | 활성 기능·현재 문서 조회 |
| POST `/auth/google/challenges` | Google nonce 생성 |
| POST `/auth/google` | Google 로그인/신규 가입 |
| POST `/users/me/google` | 기존 계정의 명시적 Google 연결 |
| GET `/users/me/auth-methods` | 내 비밀번호·Google 사용 여부 |
| GET/POST `/users/me/consents` | 약관 이력 조회/현재 동의 기록 |
| POST `/auth/password-reset/requests` | 동일 안내로 메일 요청 접수 |
| POST `/auth/password-reset/confirm` | 새 비밀번호 저장, 성공 본문 없는 204 |

외부 설정 전에는 가짜 메일과 격리 DB, 테스트 인증서로 서명한 ID token 검증을 사용하여 서버 계약을 검증합니다. 실제 Google 계정 로그인과 실제 메일 수신은 위 설정을 완료한 뒤 확인해야 합니다.
