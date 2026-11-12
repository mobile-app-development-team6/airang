# 개발 진행 기록

2026-11-12 (Asia/Seoul). 실제 경로는 `backend/`입니다. 기본 브랜치 `develop`, 시작 SHA `0e00dfe946872533b494e572fad8a2f96ca7c2ec`. 시작 시 미커밋 변경 없음. 배포·CI/CD·운영 자원은 작업 범위에서 제외합니다.

GitHub 연결 앱은 422를 반환했으나 기존 Git credential을 사용하는 REST API로 접근·쓰기 권한을 확인했습니다. Notion 5개 문서 모두 404, Figma 세션 생성은 접근 권한 오류입니다. 따라서 상세 명세와 화면 ID는 미검증이며 사용자 요청 및 기존 저장소를 근거로 작업합니다.

`docs/CONTRIBUTING.md`는 리뷰 승인 후 rebase merge를 요구하지만, 사용자가 이번 실행에서 "머지는 그냥 해도 돼"라고 명시적으로 승인했습니다. 이번 실행은 별도 사람 리뷰를 기다리지 않고 검증·충돌 확인 후 일반 rebase merge합니다. 자신의 PR을 승인하거나 GitHub의 실제 필수 검사·보호 규칙을 우회하지 않습니다. 보호 규칙 API는 private repo 플랜 제한으로 403을 반환했습니다.

| BE ID | GitHub Issue | Branch | PR | Merge SHA | Status | Tests | Blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BE-01 | #5 (closed) | chore/백엔드-프로젝트-초기세팅 | #6 (merged) | 365c02ea75572939e272e897de29e738bc4a0a84 | Done | 기존 unit 1, build 통과 | — |
| BE-02 | #11 (closed) | chore/backend-database (삭제) | #36 (merged) | 7f98b098ea5391f08e0632804a3ff3fe446f1420 | Done | typecheck/build/lint, unit 2, PostgreSQL integration 1, HTTP E2E 1 통과 | 상세 명세 미접근 |
| BE-04 | #12 (closed) | feat/backend-ai-contract (삭제) | #37 (merged) | 4c55abb0a0da43c7ee082a6c01f4d2907cce5ea8 | Done | npm ci, typecheck/build/lint, unit 2, PostgreSQL integration 1, HTTP E2E 1, Jest 계약 23 통과 | 제안 계약이며 실제 외부 AI/Android 미연동 |
| BE-05 | #13 (closed) | feature/13-backend-auth (삭제) | #38 (merged) | 40da19e86f2c015e21b1c2f136c3eae7d97d743c | Done | Node 24.22.3, build/typecheck/lint, Jest 인증 HTTP 11, migration integration 1, health E2E 1, 기존 unit 2 및 AI 계약 23 통과 | 실제 Android·Firebase/소셜 인증 미연동 |
| BE-06 | #14 (closed) | feature/14-backend-family (삭제) | #39 (merged) | bf5c354bb2cfa1f40e72cd27024a9cc97c0964a9 | Done | 인증·가족 Jest HTTP 16, migration integration 1, health E2E 1, typecheck/build/lint 통과 | 상세 명세 미접근 |
| BE-07 | #15 (closed) | feature/15-backend-children-supplies (삭제) | #40 (merged) | efded02e28450cdd3ebdbee9006df94bede46c0b | Done | Jest HTTP 21, migration integration 1, typecheck/build/lint 통과 | 외부 명세 미접근 |
| BE-08 | #16 (closed) | feature/16-backend-profile (삭제) | #42 (merged) | bea4c9755b97f0622246e359d84b26d52d9fd5d9 | Done | Jest HTTP 29, migration integration 1, typecheck/build/lint 통과 | 외부 명세·실제 앱 미검증 |
| BE-09 | #17 (closed) | feature/17-backend-content (삭제) | #41 (merged) | 1643512e1eafcbbeb2fc28663e35ef24cefa27cb | Done | Jest HTTP 25, migration integration 1, typecheck/build/lint, CLI 5 migrations 적용, seed 4→0 검증 | 개발 예제임을 표시; 실제 외부 장소 데이터 없음 |
| BE-10 | #18 (closed) | feature/18-backend-media (삭제) | #43 (merged) | 8e628e2317fe08d6e8cb00f8815420e976ae5810 | Done | Jest HTTP 35, migration integration 1, health E2E1, typecheck/build/lint 통과 | 로컬 저장소; 실제 앱 녹음·AI 등록 미검증 |
| BE-11 | #19 (closed) | feature/19-backend-play-recommendations (삭제) | #44 (merged) | f549b51f4ffc8f2bd4a7c0a7dbbca41177daeccf | Done | Jest HTTP 39, migration integration 1, typecheck/build/lint 통과; BE-12 실제 활동 반응 연계 | 규칙 기반 추천; 실제 Android·추천 품질 미검증 |
| BE-12 | #20 (closed) | feature/20-backend-activities (삭제) | #45 (merged) | 37f2d4646af0a510ebb28c5930477943436e3346 | Done | Jest HTTP 45, migration integration1, typecheck/build/lint 통과 | 실제 앱 네트워크 연결 미검증 |
| BE-13 | #21 (open) | feature/21-backend-outings (삭제) | #46 (merged; Refs) | e2bec1bed8848ff74c35f6f0a31f5f8aa0cac16d | Blocked | 로컬 API 및 직접 나들이 저장 구현; Jest HTTP48, typecheck/build/lint 통과 | 실제 장소 데이터·외부 제공자/계약/키 부재. 이슈 종료하지 않음 |
| BE-14 | #22 (closed) | feature/22-backend-dashboard-reports (삭제) | #47 (merged) | 6aa4a7e15b9e8064becc184e1d5302471345d09a | Done | Jest HTTP51, typecheck/build/lint 통과; 한국 주간 1ms 경계 검증 | 실제 Android·외부 AI 분석 미검증 |
| BE-15 | #23 (closed) | feature/23-backend-stories-casting (삭제) | #48 (merged) | 50dd3661ac4b961a9d56bd81225cfe98676275ae | Done | Jest HTTP55, 10 migrations up/down/up 통합1, typecheck/build/lint, 기존 시드 역할3·문장4 backfill 및 seed0 검증 | 실제 AI 음성·Android 미검증 |
| BE-16 | #24 (open) | feature/24-backend-voices (삭제) | #49 (merged; Refs) | 7f546027f0d7e2aa08ffcd9fed72aeb6ca95e8e1 | Blocked | 로컬 등록·WAV 전달·동의/권한·철회/삭제·취소 구현; HTTP61, AI 계약26, 11 migrations 통합1, health E2E1, typecheck/build/lint 통과 | 실제 AI 제공자 계약/키·요청 취소/삭제 보장 실검증 부재. 이슈 종료하지 않음 |
| BE-17 | #25 (open) | feature/25-backend-story-jobs (삭제) | #50 (merged; Refs) | f3911c63faea4bb9583cb4eddcc0ce1a15fb4d2f | Blocked | HTTP67, AI 계약26, 12 migrations up/down/up 통합1, typecheck/build/lint 통과; 폴링 실패 복구·늦은 생성 응답 차단 검증 | 실제 AI 제공자 오디오/만료/철회 보장 미검증. 이슈 종료하지 않음 |
| BE-18 | #26 (closed) | feature/26-backend-story-playback (삭제) | #51 (merged) | 3b143c2f57e3c63bba9ba628605ce45a300e3e34 | Done | HTTP72, 13 migrations up/down/up 통합1, unit2, health E2E1, typecheck/build/lint 통과 | AI 없이 직접 읽기 가능. 실제 앱 재생기는 미검증 |
| BE-19 | #27 (open) | feature/27-backend-account-cleanup (삭제) | #52 (merged; Refs) | 273b1ed42145d030ca2171e3ddf54789bf3b3063 | Blocked | HTTP76, 14 migrations up/down/up 통합1, typecheck/build/lint 통과; 실제 unlink·외부 삭제 실패 복구·타 가족 보존 검증 | 실제 AI 파생물 삭제 보장 미검증. 이슈 종료하지 않음 |
| BE-21 | #28 (open) | feature/28-backend-contract-e2e (삭제) | #53 (merged; Refs) | 53a4e53a503ea1d220300643d5ff6385f1261fa4 | Blocked | HTTP79, health E2E1, typecheck/build/lint 통과; 실제 TCP/HTTP adapter 및 OpenAPI 경로70 검증 | 실제 Android/AI 미준비; 계약 fixture는 실제 서비스가 아님. 이슈 종료하지 않음 |
| BE-22 | #29 (closed) | feature/29-backend-public-review-model (삭제) | #54 (merged) | 2cec57ac303fb0688c2d8279f7154b7bbeabb29f | Done | HTTP82, 15 migrations up/down/up 통합1, typecheck/build/lint 통과; 후기 권한/제약/원본 삭제 검증 | 공개 정책 미확정으로 기본 비활성 |
| BE-23 | #30 (closed) | feature/30-backend-review-publishing (삭제) | #55 (merged) | 0670f6072a34d1eb4562a66891238a2209c5be71 | Done | HTTP86, typecheck/build/lint 통과; 공개 문안·사진 동의·EXIF 없는 별도 인코딩·동시 게시·원본 보존 검증 | 공개 정책 미확정으로 기본 비활성 |
| BE-24 | #31 (closed) | feature/31-backend-public-review-feed (삭제) | #56 (merged) | 24cd4fe5ff3942e814a094dfee389768b9ff0267 | Done | 공개 피드 HTTP5 및 기존 후기7, 16 migrations up/down/up 통합1, typecheck/build/lint 통과 | 공개 정책 미확정으로 기본 비활성 |
| BE-25 | #32 (closed) | feature/32-backend-review-helpful-edit (삭제) | #57 (merged) | 744ff8d6f5607c643e961856feeacd2bbd725345 | Done | 후기 HTTP16, 17 migrations up/down/up 통합1, typecheck/build/lint 통과; 동시 도움/수정 및 원본 보존 검증 | 공개 정책 미확정으로 기본 비활성 |
| BE-26 | #33 (closed) | feature/33-backend-review-moderation (삭제) | #58 (merged) | 795018e37ef5cd34e42eb7e24a7d488af5fd8a59 | Done | 후기 HTTP21, 18 migrations up/down/up 통합1, typecheck/build/lint 통과; 감사 이력 cursor와 운영자 권한 회수 검증 | 신고/공개 운영 정책 미확정으로 기본 비활성 |
| BE-27 | #34 (closed) | feature/34-backend-public-media-cleanup (삭제) | #59 (merged) | a6216d2538164f9cb68714e61d1e7420b2191a88 | Done | 전체 HTTP105, 19 migrations up/down/up 통합1, typecheck/build/lint 통과; 실제 unlink 실패/복구·계정 cascade·신고자 상세 제거 검증 | 공개 정책 기본 비활성; 강제 종료 고아 파일은 로컬 저장소의 제한 |
| BE-28 | #35 (closed) | feature/35-backend-community-e2e (삭제) | #60 (merged) | af3b1cb8366fcfee6b2250f941fc585f69f04bd4 | Done | npm ci, typecheck/lint/build, unit2, 19 migrations 통합1, health E2E1, AI계약26, HTTP109(23 suites), OpenAPI87 경로 일치 및 CLI/seed0 통과 | 공개 정책 기본 비활성; 실제 앱/외부 AI 검증은 BE-21 별도 열린 의존성 |

BE-01은 기존 #5 및 merged PR #6을 재사용했습니다. 나머지 25개 이슈는 #11~35로 등록했습니다. 제목의 BE ID가 내부 번호이며 GitHub 번호와 다릅니다. 제외 대상 BE-03/20/29/30/31~34 이슈는 생성하지 않았습니다.

2026-11-13 컨벤션 정리: 모든 대상 이슈를 `[Feature] [BE-ID] 제목`과 저장소 Feature 템플릿(제안 배경/기능 설명/참고 자료/기타 사항)으로 갱신하고 BE 및 해당 Feat/Build/Test/Document 라벨을 적용했습니다. 기존 BE-01 설명은 보존했습니다. 이후 브랜치는 `feature/<GitHub 이슈번호>-<기능명>`을 사용하며 커밋·PR은 `[feat]`, `[test]`, `[docs]` 등의 접두어를 사용합니다. PR 템플릿의 관련 이슈/변경 내용/확인 방법/리뷰 시 확인할 사항을 채웁니다. `main`/`develop`에 직접 push하지 않고 검사 후 일반 rebase merge하며, 실제 병합 확인 뒤 해당 로컬·원격 브랜치를 삭제합니다. 미완료 외부 의존성은 `Refs`로 연결하고 이슈를 종료하지 않습니다. 이미 병합된 PR #36/#37의 과거 head 이름과 커밋 이력은 변경하지 않았습니다. 실제 시크릿이 포함되면 해당 시크릿을 폐기하고 브랜치도 폐기 후 새로 작업합니다.

