# 무료 테스트 배포: Render + Supabase

2026-11-18. 팀 개발/시연용 구성입니다. Render Hobby의 Free Web Service와 Supabase Free 조직만 사용하며 카드 등록, 유료 업그레이드 및 유료 추가 기능은 사용하지 않습니다.

## 실제 배포 결과

- API 기준 주소: **https://airang-backend-7m7p.onrender.com/api/v1**
- 상태 확인: https://airang-backend-7m7p.onrender.com/api/v1/health
- Swagger UI: https://airang-backend-7m7p.onrender.com/api/docs
- OpenAPI JSON: https://airang-backend-7m7p.onrender.com/api/docs-json
- Render: `airang-backend`, Free **$0/month · 0.1 CPU · 512MB**, Singapore, Docker. 최초 배포는 수동이었으며, 2026-11-23부터 [백엔드 CI/CD](backend-cicd.md)의 CI 통과 후 자동 배포를 사용합니다.
- [서비스 관리](https://dashboard.render.com/web/srv-dbukgs4ipgvc7397491g), [최초 배포 로그](https://dashboard.render.com/web/srv-dbukgs4ipgvc7397491g/deploys/dep-dbukgssipgvc73974b4g).
- 최초 배포 커밋: `1c0098a706e64de5dca3bf3bc4229f424c756140` (`develop`, PR #94 rebase merge). 2026-11-18 15:42 KST에 Live 확인.
- Supabase: AIRANG 조직의 `airang`, Free, Singapore. Data API Off, 비공개 `airang-media` 버킷.

외부 검증 명령:

```sh
cd backend
node scripts/smoke-hosted.mjs https://airang-backend-7m7p.onrender.com
```

8개 항목 통과: health, 합성 계정 가입, 가족 생성, 파일 멱등 업로드, WebP/EXIF 제거·비공개 조회, 다른 가족/미인증 접근 차단, 파일 삭제, 합성 계정 삭제 완료. 실제 사용자 데이터는 사용하지 않았습니다.

추가 읽기 검증에서 migration **19개**, 잔여 합성 계정 **0개**, Storage 객체 **0개**, public 테이블의 anon/authenticated 권한 **0개**를 확인했습니다. 공식 CA를 사용한 DB 연결의 TLS 소켓 `authorized=true`, Storage 버킷 `public=false`를 확인했습니다. 외부 `/api/v1/health`는 200, `/api/docs`와 `/api/docs-json`은 404, `/api/v1/public/reviews`는 503과 `PUBLIC_SHARING_DISABLED`를 반환했습니다. 공개 커뮤니티의 503은 의도된 비활성 응답입니다. 이 문단은 최초 배포 때의 기록입니다. 지금은 migration이 23개이고, `SWAGGER_ENABLED=true`여서 `/api/docs`와 `/api/docs-json`이 200으로 열립니다.

Android의 서버 기준 주소로 위 `/api/v1` URL을 사용합니다. 최초 배포 시 AI는 비활성 상태였습니다. 현재 재배포는 backend 관련 변경을 develop에 PR로 머지하면 CI 통과 후 자동 진행합니다. 수동 배포가 필요할 때도 해당 커밋의 CI 결과를 먼저 확인합니다. 휴면을 피하려고 주기적 요청을 보내지는 않습니다.

## 구성

- Nest API: Render Free, Singapore, Docker, backend 관련 `develop` 변경의 CI 통과 후 자동 배포.
- PostgreSQL: AIRANG 전용 Supabase Free 프로젝트, Singapore. 다른 앱과 공유하지 않습니다.
- 파일: 같은 프로젝트의 비공개 `airang-media` 버킷. Public과 버전 관리를 활성화하지 않습니다.
- 인증은 기존 Nest의 토큰과 가족/업로더 권한을 유지합니다. Supabase Auth나 Firestore로 전환하지 않습니다.
- AI 서비스가 설정되면 `AI_ADAPTER=http`와 서버 전용 키로 연결합니다. 공개 커뮤니티는 `PUBLIC_SHARING_ENABLED=false`로 둡니다.

## 계정 및 시크릿

Supabase 프로젝트 생성 시 Data API를 끕니다. Nest만 DB에 직접 접속합니다. 브라우저/Android에 DB 암호나 서버 전용 Storage 키를 전달하지 않습니다. Render의 환경 변수에만 자격 정보를 설정하고 `.env.deploy` 같은 로컬 파일은 Git과 Docker 컨텍스트에서 제외합니다.

| 환경 변수 | 값 |
| --- | --- |
| `DATABASE_URL` | Connect → Session pooler의 PostgreSQL URL. 실제 암호는 URL 인코딩하고 URL의 sslmode 등 SSL 옵션은 제거 |
| `DATABASE_SSL` | `true`; 인증서 검증을 끄지 않음 |
| `DATABASE_CA_FILE` | `certs/supabase-prod-ca-2021.crt`; Supabase 콘솔에서 받은 공개 CA 인증서 |
| `MEDIA_STORAGE` | `supabase` |
| `SUPABASE_URL` | 프로젝트의 HTTPS origin |
| `SUPABASE_STORAGE_KEY` | 서버 전용 secret 키 또는 legacy service_role 키 |
| `SUPABASE_MEDIA_BUCKET` | `airang-media` |
| `HOSTED_CLEANUP_ENABLED` | `true` |
| `AI_ADAPTER` | AI 서비스 연동 시 `http` |
| `AI_BASE_URL` | `https://airang-ai.onrender.com/v1/` |
| `AI_AUDIO_HOSTS` | `airang-ai.onrender.com` |
| `AI_API_KEY` | AI 서비스의 `AI_SERVICE_KEY`와 같은 서버 전용 값. Render 환경 변수에만 등록 |
| `PUBLIC_SHARING_ENABLED` | `false` |
| `SWAGGER_ENABLED` | `true`; 팀 API 문서 조회 및 Bearer 토큰을 이용한 요청 확인 |
| `UV_THREADPOOL_SIZE` | `1`; 무료 인스턴스에서 scrypt 작업 동시 실행 메모리를 제한 |
| `NODE_OPTIONS` | `--max-old-space-size=192` |

Session pooler는 IPv4 연결용이며 장기 실행 Nest/TypeORM과 migration을 위해 transaction pooler 대신 사용합니다. DB 연결 정보는 Supabase 콘솔의 실제 프로젝트 값을 확인합니다.

아래는 설정하지 않아도 되는 값입니다. 비워 두면 기본값을 씁니다.

| 환경 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `AI_TIMEOUT_MS`, `AI_REGISTER_TIMEOUT_MS`, `AI_RETRIES`, `AI_RETRY_BASE_MS` | 5000, 20000, 2, 25 | AI 서비스 호출 제한. [AI 계약](ai-contract.md) |
| `AI_POLL_GRACE_SECONDS` | 120 | 동화 작업 상태 조회가 계속 실패할 때 실패로 바꾸기까지의 시간. [동화 작업](story-jobs.md) |
| `AI_LINK_CHECK_SECONDS` | 30 | 링크가 살아 있는 끝난 작업을 AI 서비스에 다시 확인하는 주기. [동화 작업](story-jobs.md) |
| `AI_AUDIO_CACHE_TTL_SECONDS`, `AI_MODEL_VERSION` | 300, `contract-v1` | [동화 작업](story-jobs.md) |
| `GOOGLE_CLIENT_IDS`, `MAIL_PROVIDER`, `RESEND_API_KEY`, `MAIL_FROM`, `PASSWORD_RESET_URL` | 비활성 | Google 로그인과 비밀번호 재설정 메일. [외부 설정](identity-setup.md). `render.yaml`에는 없고 Render 대시보드에서 넣습니다 |
| `TRUST_PROXY` | 0 | 아래 "요청 제한과 프록시" 참조 |

## 요청 제한과 프록시

요청 제한(로그인·가입 분당 20회, 업로드·목소리 등록 분당 10회 등)은 `req.ip`로 사용자를 구분합니다. `TRUST_PROXY`가 0이면 `req.ip`는 소켓의 상대 주소입니다. Render처럼 프록시 뒤에서 실행하면 모든 요청의 상대 주소가 프록시일 수 있고, 그렇다면 제한이 사용자별이 아니라 **전체 사용자 합산**으로 적용됩니다. 여러 명이 동시에 쓰면 429가 납니다.

`TRUST_PROXY=n`(1~5)은 서비스 앞의 프록시 n개가 붙인 `X-Forwarded-For`를 믿고, 오른쪽에서 n번째 주소를 `req.ip`로 씁니다. 실제 프록시 수보다 크게 잡으면 클라이언트가 헤더를 꾸며 제한을 피할 수 있으므로, 확인 없이 켜지 않습니다. 기본값은 이전과 같은 0입니다.

확인 방법:

1. 한 네트워크(예: Wi-Fi)에서 `GET /api/v1/auth/options`를 61번 불러 429를 만듭니다(분당 60회).
2. 1분이 지나기 전에 다른 네트워크(예: LTE)에서 같은 주소를 한 번 부릅니다.
3. 429이면 제한이 합산되고 있는 것입니다. `TRUST_PROXY=1`로 재배포한 뒤 1~2를 반복하고, 여전히 429이면 2로 올립니다. 두 번째 네트워크가 200을 받는 가장 작은 값을 씁니다.
4. 그 값에서 `X-Forwarded-For: 1.2.3.4`를 직접 붙인 요청이 새 허용량을 받지 못하는지(1에서 만든 429가 유지되는지) 확인합니다. 새 허용량을 받으면 값이 너무 큽니다.

2026-11-22 현재 배포 서버에서는 이 확인을 하지 못했습니다(네트워크가 하나뿐이었습니다).

앱은 계정 화면을 다시 읽을 때마다(저장할 때마다) `GET /users/me/auth-methods`를 부릅니다. 이 경로와 `GET /users/me/consents`는 로그인한 사용자의 조회이므로 요청 제한에서 뺐고, `GET /auth/options`는 분당 60회입니다. 같은 controller의 Google 로그인·연결, 동의 저장, 비밀번호 재설정은 그대로 분당 10회입니다. 이전에는 이 조회들도 분당 10회에 묶여, 한 사용자가 1분에 11번 저장하면(또는 제한이 합산되는 환경에서 11번째 사용자가 앱을 열면) 저장은 됐는데 화면은 "요청이 많아요"가 됐습니다.

## 응답 헤더와 준비 상태

모든 응답에 `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`를 붙이고 `X-Powered-By`는 보내지 않습니다. `NODE_ENV=production`에서는 `Strict-Transport-Security: max-age=31536000`도 보냅니다. Swagger(`/api/docs`)는 `SWAGGER_ENABLED=true`인 동안 인증 없이 열려 있고 관리자 경로도 보입니다. 수업용 공개 범위를 넘기 전에 끕니다.

`GET /api/v1/health`는 프로세스가 응답하는지만 봅니다(Render의 health check). `GET /api/v1/health/ready`는 DB에 `SELECT 1`을 보내 2초 안에 응답하면 200, 아니면 503 `DATABASE_UNAVAILABLE`입니다. Render의 `healthCheckPath`를 이 경로로 바꾸지 않습니다. DB가 잠시 느릴 때 정상 프로세스가 재시작됩니다.

처리하지 못한 오류는 로그 한 줄에 오류 종류, DB 오류 코드(SQLSTATE), 경로 패턴, 호출 위치를 남깁니다. 오류 메시지는 사용자가 보낸 값을 포함할 수 있어 남기지 않습니다.

## 실행

설정은 `backend/render.yaml`에 있습니다. Blueprint 생성 시 해당 파일 경로를 지정하거나 Web Service에서 같은 값을 사용합니다. Free 플랜과 Docker root `backend`를 확인합니다.

시작 명령은 `node scripts/start-hosted.mjs`입니다. PostgreSQL advisory lock을 잡아 migration과 승인된 동작구 조사 자료 반영을 직렬화하고, 전용 DB의 public 테이블/시퀀스에서 anon/authenticated 권한 및 기본 권한을 제거한 뒤 서버를 시작합니다. 실패하면 API를 열지 않습니다. 개발용 시드는 실행하지 않습니다. 조사 자료는 내용 해시로 변경 여부를 확인해 최초 반영 또는 자료 갱신 시에만 적용합니다. 공개·추천 제한과 갱신 방법은 [나들이 문서](outings.md)를 참조하세요.

Storage는 시작할 때 비공개·버전 관리 비활성 버킷을 검사합니다. 이미지는 EXIF 제거/재인코딩 후 저장하며, 클라이언트에는 공개/서명 파일 URL을 발급하지 않습니다. 파일은 기존 권한 검사를 거친 API에서만 응답합니다. 삭제 후 실제 부재까지 확인하고 실패 시 완료로 처리하지 않습니다.

공개 CA는 Supabase 프로젝트의 Database Settings → Download certificate에 표시된 [공식 다운로드](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt)에서 받았습니다. SHA-256 지문은 `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`, 만료일은 2031-04-26입니다. 공개 인증서이며 비밀키가 아닙니다. 공급자가 CA를 변경하면 공식 인증서를 검증해 갱신합니다.

실패한 목소리/계정/공개 파일 삭제 작업은 실행 중인 인스턴스에서 60초마다 순차 재시도합니다. 중복 실행을 피하고 DB에 남은 상태를 사용합니다. 서버가 휴면인 동안 작업도 중단되며, 다음 기동 때 다시 시도합니다. 이 구성은 상시 실행 작업자의 처리 기한을 보장하지 않습니다.

## 검증 및 제한

- `/api/v1/health`와 `/api/v1/health/ready`가 HTTPS에서 200을 반환하고 `src/database/migrations`의 migration(현재 23개)이 모두 적용됐는지 확인합니다.
- 임시 테스트 계정으로 가족 생성, 사진 업로드/재조회, 다른 가족의 접근 거부, 삭제와 실제 파일 부재를 확인합니다. 실제 개인정보는 검증용으로 쓰지 않습니다.
- Render Free는 무요청 15분 후 휴면하며 재접속 준비에 약 1분이 걸릴 수 있습니다. 무료 월 실행 시간/전송/빌드 한도 초과 시 서비스가 제한될 수 있습니다. 카드가 없는 상태를 유지합니다.
- Supabase Free는 DB 500MB, 파일 1GB 등 제한이 있고 1주 비활성 시 일시정지될 수 있습니다. 무료 플랜의 운영 백업 보장을 가정하지 않습니다.
- 런타임 감사에 picomatch ReDoS advisory와 이에 연결된 TypeORM/tinyglobby/fdir 경로가 표시됩니다. 2026-11-18 현재 패치 버전이 없습니다. 앱은 사용자 입력 glob 패턴을 받지 않으며 TypeORM entities/migrations를 명시적 클래스 배열로 등록합니다. DB 모듈을 강제 다운그레이드하지 않습니다. 개발 도구 감사 결과도 별도로 보고합니다.
- 실 AI 서비스, Android 앱 전체 통합, 실제 동작구 장소 데이터와 공개 정책 확정은 별도 작업입니다.

로컬 사전 검증: 타입 검사/린트/빌드, 단위 6개, 기존 HTTP API 109개, AI 계약 26개, migration 통합 1개, health E2E 1개를 통과했습니다. 실제 Supabase를 사용하는 Docker(512MB/0.5 CPU)에서도 `node scripts/smoke-hosted.mjs http://127.0.0.1:<port>`로 가입→가족→파일 멱등 업로드→EXIF 없는 조회→다른 가족/미인증 차단→파일 삭제→가상 계정 정리를 확인했습니다. 기동 후 관찰한 유휴 메모리는 약 71MiB이며 부하 수용량 보장은 아닙니다. 실제 Render Free는 0.1 CPU이며, 위 외부 검증도 통과했지만 동시 부하·장기 휴면 복구는 별도 검증 대상입니다.

공식 참고: [Render Free](https://render.com/docs/free), [Supabase Free](https://supabase.com/pricing), [DB 연결](https://supabase.com/docs/guides/database/connecting-to-postgres), [Storage](https://supabase.com/docs/guides/storage/buckets/fundamentals), [picomatch advisory](https://github.com/advisories/GHSA-fc5q-39xc-vjpf).
