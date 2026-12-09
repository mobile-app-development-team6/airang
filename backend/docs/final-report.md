# AIRANG Backend 최종 로컬 검증 보고서

2026-11-13 (Asia/Seoul). GitHub 실제 응답을 대조한 결과입니다. [기계 판독 검증 기록](github-verification.json), [개발 진행 기록](development-progress.md), [실제 API 87개 목록](api-inventory.json)을 함께 제공합니다.

대상 26개 중 21개 완료, 5개 외부 의존성 Blocked입니다. #11~35의 25개 이슈를 생성했고 기존 #5를 재사용했습니다. 제외 BE-03/20/29/30/31~34는 생성·종료하지 않았습니다. 기능별 기본 PR 26개(기존 #6 포함)를 실제 병합했습니다. 이번에 작성한 #36~60은 검사 후 일반 rebase merge했고 main/develop 직접 push·force push·보호 규칙 우회는 하지 않았습니다. 이후 작업은 issue 번호를 포함한 feature 브랜치, 대괄호 커밋/PR 접두어, 저장소 템플릿과 BE/기능 라벨을 사용했습니다. 이미 병합된 초기 PR의 과거 head 이름/커밋 이력은 재작성하지 않았습니다.

완료: BE-01, BE-02, BE-04, BE-05, BE-06, BE-07, BE-08, BE-09, BE-10, BE-11, BE-12, BE-14, BE-15, BE-18, BE-22, BE-23, BE-24, BE-25, BE-26, BE-27, BE-28.

## 이슈·PR·실제 병합 SHA

| BE ID | Issue | 상태 | 기본 PR | Merge SHA |
| --- | --- | --- | --- | --- |
| BE-01 | [#5](https://github.com/mobile-app-development-team6/airang/issues/5) | Done | [#6](https://github.com/mobile-app-development-team6/airang/pull/6) | 365c02ea75572939e272e897de29e738bc4a0a84 |
| BE-02 | [#11](https://github.com/mobile-app-development-team6/airang/issues/11) | Done | [#36](https://github.com/mobile-app-development-team6/airang/pull/36) | 7f98b098ea5391f08e0632804a3ff3fe446f1420 |
| BE-04 | [#12](https://github.com/mobile-app-development-team6/airang/issues/12) | Done | [#37](https://github.com/mobile-app-development-team6/airang/pull/37) | 4c55abb0a0da43c7ee082a6c01f4d2907cce5ea8 |
| BE-05 | [#13](https://github.com/mobile-app-development-team6/airang/issues/13) | Done | [#38](https://github.com/mobile-app-development-team6/airang/pull/38) | 40da19e86f2c015e21b1c2f136c3eae7d97d743c |
| BE-06 | [#14](https://github.com/mobile-app-development-team6/airang/issues/14) | Done | [#39](https://github.com/mobile-app-development-team6/airang/pull/39) | bf5c354bb2cfa1f40e72cd27024a9cc97c0964a9 |
| BE-07 | [#15](https://github.com/mobile-app-development-team6/airang/issues/15) | Done | [#40](https://github.com/mobile-app-development-team6/airang/pull/40) | efded02e28450cdd3ebdbee9006df94bede46c0b |
| BE-08 | [#16](https://github.com/mobile-app-development-team6/airang/issues/16) | Done | [#42](https://github.com/mobile-app-development-team6/airang/pull/42) | bea4c9755b97f0622246e359d84b26d52d9fd5d9 |
| BE-09 | [#17](https://github.com/mobile-app-development-team6/airang/issues/17) | Done | [#41](https://github.com/mobile-app-development-team6/airang/pull/41) | 1643512e1eafcbbeb2fc28663e35ef24cefa27cb |
| BE-10 | [#18](https://github.com/mobile-app-development-team6/airang/issues/18) | Done | [#43](https://github.com/mobile-app-development-team6/airang/pull/43) | 8e628e2317fe08d6e8cb00f8815420e976ae5810 |
| BE-11 | [#19](https://github.com/mobile-app-development-team6/airang/issues/19) | Done | [#44](https://github.com/mobile-app-development-team6/airang/pull/44) | f549b51f4ffc8f2bd4a7c0a7dbbca41177daeccf |
| BE-12 | [#20](https://github.com/mobile-app-development-team6/airang/issues/20) | Done | [#45](https://github.com/mobile-app-development-team6/airang/pull/45) | 37f2d4646af0a510ebb28c5930477943436e3346 |
| BE-13 | [#21](https://github.com/mobile-app-development-team6/airang/issues/21) | Blocked | [#46](https://github.com/mobile-app-development-team6/airang/pull/46) | e2bec1bed8848ff74c35f6f0a31f5f8aa0cac16d |
| BE-14 | [#22](https://github.com/mobile-app-development-team6/airang/issues/22) | Done | [#47](https://github.com/mobile-app-development-team6/airang/pull/47) | 6aa4a7e15b9e8064becc184e1d5302471345d09a |
| BE-15 | [#23](https://github.com/mobile-app-development-team6/airang/issues/23) | Done | [#48](https://github.com/mobile-app-development-team6/airang/pull/48) | 50dd3661ac4b961a9d56bd81225cfe98676275ae |
| BE-16 | [#24](https://github.com/mobile-app-development-team6/airang/issues/24) | Blocked | [#49](https://github.com/mobile-app-development-team6/airang/pull/49) | 7f546027f0d7e2aa08ffcd9fed72aeb6ca95e8e1 |
| BE-17 | [#25](https://github.com/mobile-app-development-team6/airang/issues/25) | Blocked | [#50](https://github.com/mobile-app-development-team6/airang/pull/50) | f3911c63faea4bb9583cb4eddcc0ce1a15fb4d2f |
| BE-18 | [#26](https://github.com/mobile-app-development-team6/airang/issues/26) | Done | [#51](https://github.com/mobile-app-development-team6/airang/pull/51) | 3b143c2f57e3c63bba9ba628605ce45a300e3e34 |
| BE-19 | [#27](https://github.com/mobile-app-development-team6/airang/issues/27) | Blocked | [#52](https://github.com/mobile-app-development-team6/airang/pull/52) | 273b1ed42145d030ca2171e3ddf54789bf3b3063 |
| BE-21 | [#28](https://github.com/mobile-app-development-team6/airang/issues/28) | Blocked | [#53](https://github.com/mobile-app-development-team6/airang/pull/53) | 53a4e53a503ea1d220300643d5ff6385f1261fa4 |
| BE-22 | [#29](https://github.com/mobile-app-development-team6/airang/issues/29) | Done | [#54](https://github.com/mobile-app-development-team6/airang/pull/54) | 2cec57ac303fb0688c2d8279f7154b7bbeabb29f |
| BE-23 | [#30](https://github.com/mobile-app-development-team6/airang/issues/30) | Done | [#55](https://github.com/mobile-app-development-team6/airang/pull/55) | 0670f6072a34d1eb4562a66891238a2209c5be71 |
| BE-24 | [#31](https://github.com/mobile-app-development-team6/airang/issues/31) | Done | [#56](https://github.com/mobile-app-development-team6/airang/pull/56) | 24cd4fe5ff3942e814a094dfee389768b9ff0267 |
| BE-25 | [#32](https://github.com/mobile-app-development-team6/airang/issues/32) | Done | [#57](https://github.com/mobile-app-development-team6/airang/pull/57) | 744ff8d6f5607c643e961856feeacd2bbd725345 |
| BE-26 | [#33](https://github.com/mobile-app-development-team6/airang/issues/33) | Done | [#58](https://github.com/mobile-app-development-team6/airang/pull/58) | 795018e37ef5cd34e42eb7e24a7d488af5fd8a59 |
| BE-27 | [#34](https://github.com/mobile-app-development-team6/airang/issues/34) | Done | [#59](https://github.com/mobile-app-development-team6/airang/pull/59) | a6216d2538164f9cb68714e61d1e7420b2191a88 |
| BE-28 | [#35](https://github.com/mobile-app-development-team6/airang/issues/35) | Done | [#60](https://github.com/mobile-app-development-team6/airang/pull/60) | af3b1cb8366fcfee6b2250f941fc585f69f04bd4 |

표는 각 이슈의 기본 기능 PR입니다. 이 보고서와 실제 종료 상태 동기화는 동일 #35의 후속 문서 브랜치/PR에서 반영합니다. 테스트 PR #53/#60의 라벨은 BE/Test로 맞췄습니다.

## 검증 결과

Node 24.22.3, npm 11.19.1, 로컬 PostgreSQL 17에서 실행했습니다.

| 검증 | 실제 결과 |
| --- | --- |
| npm ci | lockfile 기준 설치 성공 |
| TypeScript / Build / Lint | 모두 통과, 최종 lint 경고 없음 |
| 기존 단위 테스트 | 2 통과 |
| PostgreSQL migration 통합 | 1 통과; 19개 전체 up/down/up, FK/unique/트랜잭션 검증 |
| health E2E | 1 통과 |
| AI adapter 계약 | 26 통과 |
| 실제 Nest HTTP / PostgreSQL / 파일 테스트 | 109 통과, 23 suites |
| Swagger 대조 | 실제 controller method/path 87개 모두 일치; 요청 DTO/인증 스키마 확인 |
| 로컬 DB CLI | 19개 migration 적용 확인; 기존 10개에서 9개 추가 적용 |
| 시드 재실행 | 추가 0건; 기존 개발 예제 4개 보존 |
| 런타임 의존성 감사 | npm audit --omit=dev: 0건 |
| 전체 의존성 감사 | 개발 도구 24건: low5/moderate17/high2 |

HTTP109에는 도메인별 API 검증 외 실제 TCP 커뮤니티 전체 흐름 3개, HTTP adapter와 명시적 로컬 AI 계약 서버 3개, 늦은 폴링 오류의 완료 상태 회귀 검증이 포함됩니다. 109개를 Android 실제 앱/AI 실제 서비스 E2E로 부풀려 보고하지 않습니다. [재실행 방법](local-integration.md)에 명령과 구분을 기록했습니다.

개발 의존성 high는 기존 @nestjs/mau 하위 tmp/undici입니다. 자동 제안은 @nestjs/mau를 다른 버전 계열로 바꾸므로 제외 범위인 배포 도구를 미검증 상태로 변경하거나 audit fix --force하지 않았습니다. 후속 도구 업데이트 때 검증이 필요합니다.

## 구현 범위와 외부 의존성

87개 API는 인증/사용자, 가족·초대·역할, 아이·준비물, 프로필·설정·찜, 개발 콘텐츠, 사진/WAV, 놀이 추천, 활동, 나들이, 대시보드·주간 리포트, 동화·캐스팅, 목소리, 생성 작업·캐시·재시도, 직접 읽기·녹음·완독, 탈퇴·삭제 추적, 공개 후기·피드·도움·신고·운영자 감사 기능입니다.

| 열린 이슈 | 남은 실제 의존성 |
| --- | --- |
| [#21 / BE-13](https://github.com/mobile-app-development-team6/airang/issues/21) | 실제 장소 데이터/제공자 계약·키·라이선스. 로컬 조회/필터/직접 나들이 저장 구현; 가짜 실제 장소 없음 |
| [#24 / BE-16](https://github.com/mobile-app-development-team6/airang/issues/24) | 실제 AI의 목소리 등록·삭제·불명확 요청 취소 보장과 키/계약 검증 |
| [#25 / BE-17](https://github.com/mobile-app-development-team6/airang/issues/25) | 실제 오디오·URL 만료·철회/파생물 삭제 계약 검증 |
| [#27 / BE-19](https://github.com/mobile-app-development-team6/airang/issues/27) | 외부 AI 모델/파생 오디오 실제 삭제 보장. 로컬 계정·DB·원본/공개 파일 삭제는 검증 완료 |
| [#28 / BE-21](https://github.com/mobile-app-development-team6/airang/issues/28) | 실제 Android Real repository와 실제 AI 서비스의 통합 실행 |

HTTP AI adapter는 실제 네트워크·인증·Timeout/재시도·스키마·URL 호스트/만료를 검사합니다. 테스트 서버는 계약 fixture이며 실제 AI 모델이 아닙니다. Mock은 simulated=true, audioReady=false, audioUrl=null로 표시합니다. 동화 시드는 프로젝트 원작 개발 예제이고 실제 장소를 시드하지 않았습니다. Android의 기존 Mock slug와 서버 UUID 차이는 문서화했으며 Android/AI 소스는 변경하지 않았습니다.

Notion 명세 5개는 접근 시 404, Figma는 권한 오류였습니다. 실제 명세/화면을 확인했다고 간주하지 않고 접근 가능한 저장소와 사용자 요청을 기준으로 구현했습니다.

## 보안·개인정보

인증/refresh 재사용·회전 경쟁, 가족 간 격리, 마지막 owner, 작성자 권한, 엄격한 DTO, 멱등/낙관적 버전, 업로드 실제 포맷/크기/WAV 검사, EXIF 제거, 비공개 샘플 접근, 동의 철회/삭제 경합을 검증했습니다. 생성 캐시는 목소리 철회로 즉시 무효화되고 늦은 응답은 되살릴 수 없습니다. 이미 완료된 작업을 늦은 폴링 실패가 partial로 되돌리는 회귀도 재현·수정했습니다.

공개 DTO는 원본 가족/아이/작성자/미디어 ID·이름·생일·사설 파일 URL을 포함하지 않습니다. 별도 일반 별칭/연령대/동네/재인코딩 이미지로 게시하고 문안/사진 동의를 분리합니다. 도움/신고 중복, DB 기반 운영자 권한, 숨김/복구 감사, 원본 보존과 철회 접근 차단을 실제 HTTP/DB로 검증했습니다. 계정/공개 파일 삭제는 실제 unlink 실패·복구와 FK cascade 후 정리까지 확인했습니다.

PUBLIC_SHARING_ENABLED=false를 유지합니다. 알려진 개인정보 문안 검사와 사진 공개 동의가 모든 이름·얼굴·텍스트의 자동 비식별화를 보장하지는 않습니다. 공개/신고·보관 정책 승인 전 활성화하지 않습니다. 이미 다운로드한 공개 데이터는 회수할 수 없고 파일 쓰기/DB commit 사이 강제 종료로 생기는 고아 파일은 로컬 저장소의 제한입니다.

변경 범위는 backend/ 내부입니다. .env·.data·dist·node_modules는 추적하지 않으며 변경분 패턴 점검에서 GitHub/AWS 토큰·개인키 후보가 없었습니다. 로컬 DB 비밀번호/fixture 키는 명시적 폐기 가능한 테스트 값입니다. 이 점검을 전체 과거 이력에 대한 완전한 시크릿 감사로 주장하지 않습니다.

## 추후 운영 준비

이번에는 배포·CI/CD·클라우드·운영 DB/Secret/IAM·모니터링/백업 인프라를 만들거나 변경하지 않았습니다. 실제 AI/장소 계약·키·삭제 보장과 Android 연결, 공개/신고/보관 정책, 운영 저장소 수명/고아 파일 정책, trusted cleanup worker 실행·관찰, 개발 도구 의존성 업데이트, 배포/CI 및 운영 복구 절차는 별도 작업입니다. 로컬 테스트 DB는 127.0.0.1:55432의 전용 컨테이너이며 최종 19 migrations/개발 예제4 상태로 유지했습니다.

