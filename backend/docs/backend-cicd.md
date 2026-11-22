# 백엔드 전용 CI/CD

이슈 #213. AI·Android와 저장소를 함께 사용하되, backend 관련 변경만 검사하고 `develop`의 CI가 통과하면 기존 Render `airang-backend`에 자동 배포합니다. GitHub 컨벤션대로 이슈 → 기능 브랜치 → PR → rebase merge를 사용하며 main/develop에 직접 push하지 않습니다.

## 실행 조건

GitHub Actions 설정: `.github/workflows/backend-ci.yml` (`Backend CI` → `Backend checks`).

| 변경 | PR 대상 develop에서 CI | develop 머지 후 CI·백엔드 자동 배포 |
| --- | --- | --- |
| `backend/**` | 실행 | CI 성공 후 배포 |
| `.github/workflows/backend-ci.yml` | 실행 | CI 성공 후 배포 |
| `ai/**`만 변경 | 실행 안 함 | 백엔드 배포 안 함 |
| `android/**`만 변경 | 실행 안 함 | 백엔드 배포 안 함 |
| 루트 README 등 나머지 파일만 변경 | 실행 안 함 | 백엔드 배포 안 함 |
| backend와 다른 영역을 함께 변경 | 실행 | backend CI 성공 후 백엔드 배포 |

`backend/docs/**`나 `backend/.env.example`도 backend 변경에 포함합니다. 아직 공용 패키지 의존성이 없으므로 다른 루트 경로를 포함하지 않습니다. 향후 backend가 공용 코드에 의존하면 CI paths와 Render included paths를 함께 갱신합니다.

수동 `workflow_dispatch`는 GitHub Actions에서 검증을 다시 실행하는 용도입니다. PR에서는 운영 배포하지 않습니다. AI/Android 서비스의 CI·배포 설정은 이 구성에서 변경하지 않습니다.

## CI 내용

Ubuntu 24.04 runner, Node 24.22.3, PostgreSQL 17 임시 service container를 사용합니다. 하나의 job에서 아래 항목이 모두 끝나야 검사가 성공합니다.

1. `npm ci` — backend lockfile 기준 설치, npm cache 사용.
2. typecheck·lint·unit test.
3. migration apply/revert/reapply·DB persistence 통합 검사.
4. HTTP API·Swagger 회귀 검사.
5. 로컬 fixture 기반 AI 어댑터 계약 검사.
6. 임시 테스트 DB migration과 health E2E.
7. production Docker 이미지 빌드. 이미지 registry로 push하지 않습니다.

검사는 `backend/`에서 실행됩니다. AI 어댑터 계약 검사는 Nest 백엔드의 외부 연동 코드를 확인하는 것으로, `ai/` 프로젝트를 빌드하거나 실제 AI 공급자를 호출하는 작업이 아닙니다.

DB는 runner의 loopback 주소 `127.0.0.1:5432/airang_test`만 사용합니다. API/DB 통합 검사는 별도 스키마를 만들고 정리합니다. workflow에 적힌 `ci-test-only`는 실행마다 폐기되는 테스트 DB 전용 값이며 운영 자격 정보가 아닙니다. 운영 DB·Supabase·Google·Resend·AI API 키나 Render deploy hook은 CI에 전달하지 않습니다.

권한은 `contents: read`, checkout의 자격 정보 보관은 비활성입니다. GitHub 공식 checkout/setup-node는 커밋 SHA로 고정했습니다. 최대 실행 시간은 20분이며, 같은 PR/브랜치에서 새 실행이 시작되면 이전 실행은 취소합니다.

## Render 설정

대상: 기존 `airang-backend` 서비스 (`srv-dbukgs4ipgvc7397491g`). 새 서비스를 만들지 않습니다.

| 설정 | 값 |
| --- | --- |
| 연결 브랜치 | `develop` |
| Root Directory | `backend` |
| Dockerfile / build context | `./Dockerfile` / `.` (backend 기준) |
| Docker 시작 명령 | `node scripts/start-hosted.mjs` |
| Auto-Deploy | **After CI Checks Pass** |
| Build Filters / Included Paths | `backend/**`, `.github/workflows/backend-ci.yml` |
| Ignored Paths | 없음 |
| Health Check | `/api/v1/health` |

Render build filter 경로는 Root Directory와 관계없이 **저장소 루트 기준**입니다. rootDir과 필터가 backend만 선택하고 Docker build context도 backend이므로 AI/Android를 빌드하지 않습니다. `backend/render.yaml`에 같은 `autoDeployTrigger: checksPass`와 `buildFilter.paths`를 기록합니다.

현재 서비스를 대시보드로 관리한다면 YAML을 수정하는 것만으로 실제 설정이 바뀌지 않습니다. 기존 서비스 Settings → Build & Deploy에서도 위 값을 적용해야 합니다. 새 Blueprint나 중복 서비스를 만들지 않습니다.

Render는 연결 브랜치의 커밋에서 GitHub Actions 등 **감지한 모든 CI 검사**가 통과할 때 배포합니다. 검사 0개이거나 실패한 검사가 있으면 자동 배포하지 않습니다. 다른 파트가 같은 커밋에 CI를 추가한다면 그 검사 결과도 영향을 줄 수 있습니다. 현재 Backend checks에는 실제 필수 명령을 건너뛰는 조건이나 `continue-on-error`가 없습니다.

시작 시 기존 hosted script가 migration·승인된 장소 자료 import를 처리하고 서버를 실행합니다. CI가 운영 DB에 migration이나 seed를 실행하지 않습니다. 배포 시작 절차가 실패하면 새 버전이 정상 시작하지 못하므로 Render 로그를 확인합니다. 이전 애플리케이션을 다시 배포하는 것과 이미 적용된 DB migration의 되돌리기는 별개입니다.

## 검증·운영 순서

1. backend 기능 PR에서 `Backend CI / Backend checks`가 성공했는지 확인합니다.
2. PR을 develop에 rebase merge합니다. 머지 후 새 commit SHA에서 push CI가 다시 실행됩니다.
3. 해당 SHA의 CI 성공 뒤 Render Deploys에서 **자동** 배포가 생성됐는지 확인합니다. Manual Deploy 버튼을 누르는 것은 자동 배포 검증이 아닙니다.
4. Render의 성공 커밋이 develop의 대상 SHA와 일치하는지 확인합니다.
5. `GET /api/v1/health`와 `GET /api/v1/health/ready`의 200, 필요 시 Swagger·해당 기능을 확인합니다.

실패 시 Actions의 실패 step을 수정하고 기능 브랜치·PR로 다시 반영합니다. CI 실패를 무시하려고 Auto-Deploy를 On Commit으로 바꾸지 않습니다. Actions가 비활성화되거나 실행 한도가 소진되면 CI가 끝나지 않아 배포도 대기할 수 있습니다. GitHub Actions와 Render의 포함 실행/빌드 한도를 사용하며 이 구성 때문에 유료 플랜·지출 한도를 추가하지 않습니다.

수동 배포·재시작·환경 변수 변경으로 인한 배포는 Render의 경로 필터/CI 대기 흐름과 다를 수 있습니다. 운영 시크릿은 Render Environment에서 관리하고 커밋하지 않습니다. 필수 브랜치 보호 규칙을 새로 만들지는 않았으므로 개발자가 CI 실패 PR을 강제로 머지하지 않도록 팀 흐름을 유지합니다.

공식 참고: [Render 자동 배포·CI 대기](https://render.com/docs/deploys), [monorepo·경로 필터](https://render.com/docs/monorepo-support), [Blueprint 필드](https://render.com/docs/blueprint-spec), [GitHub workflow 문법](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
