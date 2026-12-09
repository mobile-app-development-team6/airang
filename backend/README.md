# AIRANG Backend

AIRANG의 NestJS 12 기반 TypeScript API 서버입니다. 인증·가족·아이·준비물·콘텐츠·추천·활동·주간 리포트·동화·음성 연동·공개 후기·신고 API를 제공합니다. [DB 실행·검증](docs/database.md)과 [로컬 통합 검증](docs/local-integration.md)을 먼저 확인하세요. Health는 프로세스 생존 확인이며 DB·AI readiness를 의미하지 않습니다. 실제 Android/AI/장소 데이터 제공자 미연결은 [개발 진행 기록](docs/development-progress.md)에 구분합니다.

## 요구 환경

- Node.js 24.15.0 이상 (이번 검증: 24.22.3)
- npm 11.19.1 이상 (이번 검증: 11.19.1)

## 로컬 실행

저장소의 `backend/`에서 실행합니다.

```bash
cd backend
npm ci
cp .env.example .env
npm run migration:run
npm run seed
npm run start:dev
```

Windows PowerShell에서는 `Copy-Item .env.example .env`를 사용합니다. `.env`는 Git에 포함되지 않습니다. 설정값은 다음과 같습니다.

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, `production` 중 하나 |
| `PORT` | `3000` | 1~65535 사이의 포트 번호 |
| `CORS_ORIGINS` | 빈 값 | 허용할 웹 Origin을 쉼표로 구분. 예: `http://localhost:5173,https://app.example.com` |
| `SWAGGER_ENABLED` | 개발/테스트 `true`, 운영 `false` | Swagger 공개 여부 (`true`/`false`) |
| `DATABASE_URL` | 필수 | PostgreSQL 연결 URL |
| `DATABASE_SSL` | `false` | TLS 및 인증서 검증. 운영에서는 `true` 필수 |
| `AI_ADAPTER` | 코드 기본 `disabled`, 예제 `mock` | Mock은 개발/테스트 전용이며 실제 생성 음성으로 표시하지 않음 |
| `MEDIA_ROOT` | `.data/media` | backend/.data 내부의 비공개 로컬 저장소 |
| `PUBLIC_SHARING_ENABLED` | `false` | 공개/개인정보/신고 정책 승인 전 비활성 유지 |

`CORS_ORIGINS`가 비어 있으면 브라우저 교차 출처 요청을 허용하지 않습니다. Android 네이티브 HTTP 통신에는 일반적으로 브라우저 CORS 설정이 적용되지 않습니다. 운영 환경에서 Swagger가 필요하다면 `SWAGGER_ENABLED=true`를 명시합니다.

## 확인 및 빌드

```bash
npm run build
npm run lint
npm test
npm run test:e2e
npm run test:integration
npm run test:api
npm run test:contract
```

서버 실행 후:

- Health: `GET http://localhost:3000/api/v1/health` → `{"status":"ok","service":"airang-backend"}`
- Swagger UI: `http://localhost:3000/api/docs` (활성화된 환경에서만)
- [Swagger 연동 가이드](docs/swagger.md): 배포 문서, 인증, 요청·응답 예시, 파일 업로드와 문서 검증 방법
- [Google·비밀번호 재설정·정식 약관 설정](docs/identity-setup.md): 외부 설정, 신규 가입 활성화 조건과 연동 API
- [백엔드 CI/CD](docs/backend-cicd.md): backend 변경 검사와 develop 머지 후 Render 자동 배포
- [초대·호칭·동네](docs/invite-profile.md), [가족 장소 찜](docs/family-favorites.md), [지역 선택 조회](docs/place-areas.md)

## Docker

`backend/`에서 이미지를 빌드합니다.

```bash
docker build -t airang-backend .
docker run --rm -p 3000:3000 -e PORT=3000 -e DATABASE_URL="$DATABASE_URL" airang-backend
```

컨테이너는 Node.js 24.15.0 기반 이미지를 사용하며 비루트 사용자로 실행됩니다. 다른 포트를 사용하려면 `-e PORT=<포트>`와 `-p <호스트포트>:<포트>`를 함께 바꿉니다.

## 개발 현황

이슈·PR·실제 병합 SHA·검증 결과 및 미완료 영역은 [개발 진행 기록](docs/development-progress.md)에 유지합니다. 각 기능의 API와 정책은 `docs/`에 기록합니다. 실제 Android·AI·외부 콘텐츠 제공자 연결은 로컬 계약 검증과 구분합니다.

시드는 프로젝트에서 작성한 개발용 놀이·짧은 동화 예제이며 실제 장소 데이터가 아닙니다. [AI 계약](docs/ai-contract.md), [생성 작업/캐시](docs/story-jobs.md), [직접 읽기/녹음](docs/story-playback.md), [탈퇴·삭제 추적](docs/account-deletion.md), [공개 후기·미디어·운영자 정책](docs/community.md)을 참고하세요. 외부 삭제 실패와 공개 파일 정리는 trusted `cleanup:voices`, `cleanup:accounts`, `cleanup:public-media` 명령으로 재시도합니다. 자동 배포는 [백엔드 CI/CD](docs/backend-cicd.md)를 사용하며 별도의 상시 worker는 구성하지 않았습니다.
