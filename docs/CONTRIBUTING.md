# AIRANG 협업 규칙

**이슈 생성 → 브랜치 생성 → 작업·커밋 → PR → 리뷰 승인 → Rebase and merge → 브랜치 삭제** 순서로 진행합니다. 이슈가 자동으로 닫히지 않았다면 병합 결과를 확인한 후 닫습니다.

## 브랜치

| 브랜치 | 용도 |
| --- | --- |
| `main` | 배포 기준 |
| `develop` | 개발 통합 |
| `feature/이슈번호-기능명` | 기능 개발. 예: `feature/9-motion-readme` |
| `hotfix/이슈번호-기능명` | 버그 수정 |
| `release/버전` | 배포 준비 |

`main`과 `develop`에는 직접 push하지 않습니다. 최신 `develop`에서 기능 브랜치를 만들고 `develop` 대상으로 PR을 엽니다. 병합은 팀 규칙에 따라 **Rebase and merge**를 사용합니다.

## 이슈·커밋·PR

- 이슈는 [Feature](../.github/ISSUE_TEMPLATE/feature_request.md) 또는 [Bug](../.github/ISSUE_TEMPLATE/bug_report.md) 템플릿으로 작성하며 제목은 `[Feature]`, `[Bug]`로 시작합니다.
- 커밋은 변경 목적에 따라 나눕니다. 단순 날짜나 번호 대신 구현 내용을 적습니다.
- PR은 [PR 템플릿](../.github/PULL_REQUEST_TEMPLATE.md)을 따르고 제목에도 커밋 접두어를 사용합니다. 관련 이슈에 `Closes #이슈번호`를 적습니다.
- 실행한 빌드·테스트·화면 검증 결과와 실행하지 못한 항목을 PR에 남깁니다.

| 접두어 | 용도 |
| --- | --- |
| `[feat]` | 새로운 기능 |
| `[fix]` | 버그 수정 |
| `[docs]` | README 등 문서 |
| `[refactor]` | 동작 변화 없는 구조 정리 |
| `[perf]` | 성능 개선 |
| `[test]` | 테스트 추가·수정 |
| `[build]` | Gradle 등 빌드 설정 |
| `[ci]` | CI/CD |

예: `[feat] AIRANG 브랜드 오프닝 연결`, `[docs] 프로젝트 소개와 실행 안내 정리`

## 설정·시크릿

`local.properties`, Firebase 설정, API 키, 서명 키와 개인 환경 파일은 커밋하지 않습니다. 이미 시크릿을 올렸다면 파일 삭제만으로 이력이 사라지지 않으므로 시크릿을 폐기·재발급하고, 팀 규칙에 따라 해당 브랜치를 폐기한 뒤 새 브랜치로 작업합니다.

DB·BE·FE의 세부 네이밍 규칙은 팀에서 합의 후 이 문서에 추가합니다.
