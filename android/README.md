# AIRANG Android

공통 Compose UI, 홈·함께하기(HM-01·02), 놀이(PL-01~06)와 기록(RC-01·02)을 구현한 Android 앱입니다.
외부 서비스 설정 없이 `mockDebug`로 놀이 시작 → 기록 저장·조회·수정·삭제 흐름을 실행할 수 있습니다.
[놀이·기록 화면 매핑과 이슈 #7 검증](docs/play-record.md) · [공통 기반·홈 이슈 #3 기록](docs/home-together.md)

## 개발 환경

| 항목 | 고정 버전 / 설정 |
| --- | --- |
| Gradle 실행 JDK | 21 (`gradle/gradle-daemon-jvm.properties`) |
| Java·Kotlin 바이트코드 대상 | JVM 17 |
| Gradle Wrapper | 9.5.0 |
| Android Gradle Plugin | 9.3.3 |
| Kotlin Compose compiler plugin | 2.2.10 |
| Android SDK | compile / target 37, min 26 |
| Android SDK Build Tools | 36.0.0 |
| Compose UI·Foundation·Tooling | 1.10.4 |
| Material3 | 1.4.0 |
| Activity Compose | 1.13.0 |
| Lifecycle Runtime Compose·ViewModel KTX | 2.11.0 |
| Coroutines Android·Test | 1.9.0 |
| AndroidSVG | 1.4 |
| JUnit / AndroidX Test JUnit·Runner | 4.13.2 / 1.3.0·1.7.0 |
| Compose UI Test | 1.10.4 |

기존 로컬 프로젝트에서 빌드한 버전 조합을 재사용합니다. Gradle 실행 JDK와 바이트코드 대상 버전은 서로 다릅니다.
AGP 9의 내장 Kotlin을 사용하므로 `org.jetbrains.kotlin.android` 플러그인을 추가하지 않습니다.
macOS의 한글 경로에서 기존 Kotlin 증분 컴파일 오류가 재현되어 `kotlin.incremental=false`를 유지했습니다. 컴파일은 수행하며 증분 캐시만 사용하지 않습니다.

## Android Studio에서 실행

1. 팀 저장소를 클론한 후 **`android/` 폴더**를 Open합니다.
2. JDK 21을 설치하고 Gradle JDK로 선택합니다. Gradle daemon 설정도 JDK 21을 요청합니다.
3. SDK Manager에서 Android SDK Platform 37, Build Tools 36.0.0, Platform Tools를 설치합니다.
4. Gradle Sync를 완료합니다. SDK 경로는 Android Studio가 만드는 `local.properties`에서 관리하며 Git에 포함하지 않습니다.
5. Build Variants에서 `mockDebug`, 실행 구성에서 `app`을 선택합니다.
6. API 26 이상 에뮬레이터 또는 실제 기기를 선택하고 Run을 누릅니다. 개발 검증에는 Pixel 5 / API 34를 사용합니다.

처음에는 Gradle과 의존성을 다운로드할 인터넷 연결이 필요합니다. Mock 앱 실행에는 Firebase 파일, 계정, API 키 또는 백엔드 서버가 필요하지 않습니다.

## 명령줄 빌드와 실행

아래 명령은 팀 저장소 루트에서 시작합니다. Android SDK 경로가 설정되어 있어야 하며, 실행하려면 기기를 먼저 연결합니다.

```sh
cd android
./gradlew :app:assembleMockDebug :app:assembleRealDebug
./gradlew :app:testMockDebugUnitTest :app:lintMockDebug :app:lintRealDebug
./gradlew :app:installMockDebug
adb shell am start -n com.airang.app.mock/com.airang.app.MainActivity
```

실제 연동 모드의 기본 안내 화면은 다음 명령으로 확인합니다.

```sh
./gradlew :app:installRealDebug
adb shell am start -n com.airang.app/com.airang.app.MainActivity
```

APK는 `app/build/outputs/apk/{mock,real}/debug/`, Lint 보고서는 `app/build/reports/`에 생성됩니다.
Windows에서는 `./gradlew` 대신 `gradlew.bat`를 사용합니다.

## 실행 모드와 현재 범위

| Variant | 앱 이름 | applicationId | 현재 동작 |
| --- | --- | --- | --- |
| `mockDebug` | AIRANG · 로컬 | `com.airang.app.mock` | 홈·함께하기, 놀이 진행·기록 CRUD, 로컬 저장 |
| `realDebug` | AIRANG | `com.airang.app` | 실제 연동 설정이 필요하다는 안내 |

`BuildConfig.MOCK_MODE`로 화면을 구분하고 두 앱을 별도로 설치할 수 있습니다. 실제 모드가 Mock 데이터로 대체되지 않습니다.
샘플 가족은 ‘지우 · 4세’이며 신규 설치 시 기록은 비어 있습니다. `MockRepository`는 정적 놀이 목록과 SharedPreferences 기반 `LocalRecordStorage`를 사용합니다. 기존 앱과 같은 applicationId로 업데이트하면 저장된 기록과 조건·초안을 유지합니다.

홈 또는 함께하기의 놀이 버튼에서 조건 → 추천 → 상세 → 타이머 → 반응 기록 → 완료 → 기록 상세로 이동합니다. 기록 탭에서는 날짜별 목록·유형 필터·조회·수정·삭제를 사용할 수 있습니다. 저장·수정·삭제 후 홈 주간 요약과 기록 목록이 갱신됩니다.

함께하기의 세 카드는 동일한 비중을 유지합니다. 동화·나들이·마이·주간 리포트·직접 기억 작성·찜 목록·프로필·알림은 준비 중 안내이며, 생성 이야기는 실제 AI 대신 기록된 사실을 사용하는 ‘기본 이야기’입니다. 브랜드 오프닝과 스크롤 애니메이션은 후속 이슈에서 연결합니다.

타이머는 일시정지 시간을 제외합니다. 같은 부팅에서는 앱이 배경에 있는 시간도 실행 중이었다면 포함하며, 재부팅 시 마지막 체크포인트에서 일시정지 상태로 복구합니다. 화면을 떠날 때와 진행 중 주기적으로 체크포인트를 남깁니다. 반응은 필수, 시간은 1~1440분, 메모는 최대 200자이며 사진은 선택입니다. 작성 중 뒤로가기로 계속 작성·나중에 이어 쓰기·버리기를 선택할 수 있습니다.

Mock 화면 제목을 길게 누르면 개발용 상태 확인 창이 열립니다. 추천 실패·빈 결과·저장 실패·기록 조회 실패를 다음 해당 요청에 한 번 적용할 수 있습니다. 상태 변경은 실제 가족 데이터나 서버에 영향을 주지 않습니다.

`UnconfiguredRealRepository`는 미설정 오류를 반환하며 Real 화면은 Mock 가족·탭·기록을 노출하지 않습니다. Firebase·NestJS·AI·인증 연동은 포함하지 않았습니다. 실제 서비스의 applicationId는 서비스 등록 전에 팀과 확정합니다.
화면은 시스템 영역을 피하고 최대 본문 너비 600dp, 세로 스크롤 및 글자 확대에 대응합니다. 큰 글자에서는 홈 헤더와 주요 카드가 세로로 배치되고, 안내 메시지는 카드 위에 겹치지 않도록 별도 공간을 사용합니다.

## 테스트

JVM 테스트는 위의 `testMockDebugUnitTest`로 실행합니다. 연결된 API 26 이상 기기에서 UI와 실제 로컬 저장을 확인하려면 다음을 실행합니다. 테스트는 임의 이름의 별도 SharedPreferences를 사용합니다.

```sh
./gradlew :app:assembleMockDebugAndroidTest
adb install -r app/build/outputs/apk/mock/debug/app-mock-debug.apk
adb install -r app/build/outputs/apk/androidTest/mock/debug/app-mock-debug-androidTest.apk
adb shell am instrument -w com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

`-r` 설치는 기존 앱 데이터를 유지합니다. 사용 중인 기기에서는 테스트 전 APK를 별도로 보관하거나 전용 테스트 에뮬레이터를 사용하세요. `connectedMockDebugAndroidTest`는 앱 설치·제거를 관리하므로 개인 기록이 있는 기기 대신 전용 기기에서 실행합니다.

320dp·글자 150% 조건과 복원 방법은 [검증 문서](docs/play-record.md#검증-재현)에 정리했습니다.

## Git에 포함하는 파일

Gradle Wrapper 스크립트, 설정, `gradle-wrapper.jar`를 함께 커밋합니다. 루트 `.gitignore`의 `*.jar` 규칙은 `android/.gitignore`에서 Wrapper 경로에 한해 예외 처리했습니다. `gradlew`의 실행 권한도 유지합니다. `.gitattributes`로 Unix 스크립트는 LF, Windows 배치 파일은 CRLF를 사용합니다.
`local.properties`, `.gradle/`, `.kotlin/`, `.idea/`, `build/`, APK, 개인 환경 파일, Firebase 설정과 서명 키는 제외합니다.

## 작업 흐름

이슈 → `feature/이슈번호-기능명` → 작업·테스트 → `develop` 대상 PR → 리뷰 승인 → rebase merge → 브랜치 삭제 순서입니다.
커밋과 PR 제목은 팀의 `[build]`, `[feat]`, `[test]`, `[docs]` 등의 접두어 규칙을 사용합니다. `main`과 `develop`에 직접 push하지 않습니다.
현재 작업은 이슈 #7 / `feature/7-play-record`이며 PR에 `Closes #7`을 포함합니다.

## 검증 결과

2026-11-12, macOS / JDK 21 / Pixel 5 API 34 에뮬레이터 기준입니다.

- Mock·Real Debug 및 AndroidTest APK 빌드 성공. 신규 의존성 없이 기존 고정 버전을 재사용했습니다.
- JVM 테스트 11개, 기본 환경 기기 테스트 15개, 320dp·글자 150% UI 테스트 6개 통과.
- Lint 각 모드 오류 0개·경고 15개. 상세 내용은 [검증 문서](docs/play-record.md)에 기록했습니다.
- 실제 Activity의 프로세스 종료·재실행 후 일시정지 타이머, 빈 시간 입력을 가진 초안, 저장 완료 기록의 복원을 확인했습니다.
- 시스템 사진 선택기 진입·취소와 입력 유지, Mock·Real 모드 구분을 확인했습니다.
- 요청한 8개 화면의 Figma 컨텍스트·오른쪽 설명·스크린샷과 구현 캡처를 확인했고, 원본 SVG 총 45개의 해시·크기를 검증했습니다.
- 실물 기기, API 26·37 런타임, 실제 재부팅, TalkBack, Release 빌드 및 사진 공급자별 선택·권한 회수는 실행하지 않았습니다.

다음 이슈는 브랜드 오프닝·스크롤 등장·상호작용 애니메이션 이관 및 성능·사용성 검증입니다.
