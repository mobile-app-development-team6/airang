# 개발 진행 기록

2026-11-12 (Asia/Seoul). 실제 경로는 `backend/`입니다. 기본 브랜치 `develop`, 시작 SHA `0e00dfe946872533b494e572fad8a2f96ca7c2ec`. 시작 시 미커밋 변경 없음. 배포·CI/CD·운영 자원은 작업 범위에서 제외합니다.

GitHub 연결 앱은 422를 반환했으나 기존 Git credential을 사용하는 REST API로 접근·쓰기 권한을 확인했습니다. Notion 5개 문서 모두 404, Figma 세션 생성은 접근 권한 오류입니다. 따라서 상세 명세와 화면 ID는 미검증이며 사용자 요청 및 기존 저장소를 근거로 작업합니다.

`docs/CONTRIBUTING.md`는 리뷰 승인 후 rebase merge를 요구합니다. 자신의 PR을 승인하지 않으며 리뷰 승인이 없으면 병합하지 않습니다. 보호 규칙 API는 private repo 플랜 제한으로 403을 반환했습니다. 승인·보호 규칙을 우회하지 않습니다.

| BE ID | GitHub Issue | Branch | PR | Merge SHA | Status | Tests | Blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BE-01 | #5 | chore/백엔드-프로젝트-초기세팅 | #6 | 365c02e | Done | 기존 unit 1, build 통과 | — |
| BE-02 | #11 | chore/backend-database | #36 | — | In Progress | typecheck/build/lint, unit 2, PostgreSQL integration 1, HTTP E2E 1 통과 | 리뷰 승인 및 병합 대기 |
| BE-04 | #12 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-05 | #13 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-06 | #14 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-07 | #15 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-08 | #16 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-09 | #17 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-10 | #18 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-11 | #19 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-12 | #20 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-13 | #21 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-14 | #22 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-15 | #23 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-16 | #24 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-17 | #25 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-18 | #26 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-19 | #27 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-21 | #28 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-22 | #29 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-23 | #30 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-24 | #31 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-25 | #32 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-26 | #33 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-27 | #34 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |
| BE-28 | #35 | — | — | — | Not Started | 미실행 | 선행 이슈 및 상세 명세 확인 |

BE-01은 기존 #5 및 merged PR #6을 재사용했습니다. 나머지 25개 이슈는 #11~35로 등록했습니다. 제목의 BE ID가 내부 번호이며 GitHub 번호와 다릅니다. 제외 대상 BE-03/20/29/30/31~34 이슈는 생성하지 않았습니다.

