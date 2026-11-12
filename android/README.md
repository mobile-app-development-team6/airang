# AIRANG Android

이슈 #1의 Android 개발 환경과 기본 Compose 실행 화면입니다.
공통 디자인 시스템, 홈·함께하기, 놀이·기록 및 애니메이션은 후속 이슈에서 연결합니다.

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

처음에는 Gradle과 의존성을 다운로드할 인터넷 연결이 필요합니다. 기본 화면 실행에는 Firebase 파일, 계정, API 키 또는 백엔드 서버가 필요하지 않습니다.

## 명령줄 빌드와 실행

아래 명령은 팀 저장소 루트에서 시작합니다. Android SDK 경로가 설정되어 있어야 하며, 실행하려면 기기를 먼저 연결합니다.

```sh
cd android
./gradlew :app:assembleMockDebug :app:assembleRealDebug
./gradlew :app:lintMockDebug :app:lintRealDebug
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
| `mockDebug` | AIRANG · 로컬 | `com.airang.app.mock` | 로컬 개발 모드 안내 |
| `realDebug` | AIRANG | `com.airang.app` | 실제 연동 설정이 필요하다는 안내 |

`BuildConfig.MOCK_MODE`로 화면을 구분하고 두 앱을 별도로 설치할 수 있습니다. 실제 모드가 Mock 데이터로 대체되지 않습니다.
이번 이슈에는 Repository, Firebase·NestJS·AI 연동, 기능 화면, 기록 저장 및 인증이 없습니다. 실제 서비스의 applicationId는 서비스 등록 전에 팀과 확정합니다.
기본 화면은 실제 시스템 영역을 피해서 배치하고, 글자 확대나 작은 화면에서는 스크롤할 수 있습니다.

## Git에 포함하는 파일

Gradle Wrapper 스크립트, 설정, `gradle-wrapper.jar`를 함께 커밋합니다. 루트 `.gitignore`의 `*.jar` 규칙은 `android/.gitignore`에서 Wrapper 경로에 한해 예외 처리했습니다. `gradlew`의 실행 권한도 유지합니다. `.gitattributes`로 Unix 스크립트는 LF, Windows 배치 파일은 CRLF를 사용합니다.
`local.properties`, `.gradle/`, `.kotlin/`, `.idea/`, `build/`, APK, 개인 환경 파일, Firebase 설정과 서명 키는 제외합니다.

## 작업 흐름

이슈 #1의 작업 브랜치는 `feature/1-android-init`이며 PR 대상은 `develop`입니다.
커밋과 PR 제목은 팀의 `[build]`, `[feat]`, `[docs]` 등의 접두어 규칙을 사용합니다. `main`과 `develop`에 직접 push하지 않습니다.
PR에 `Closes #1`을 포함하고 리뷰 승인 후 rebase merge합니다. 병합 후 작업 브랜치를 삭제하고 이슈 종료 여부를 확인합니다.

## 이슈 #1 검증 결과

- 2026-11-12, macOS / JDK 21 / Pixel 5 API 34 에뮬레이터에서 확인했습니다.
- `assembleMockDebug`, `assembleRealDebug`, `lintMockDebug`, `lintRealDebug` 성공.
- Lint는 각 모드 오류 0개·경고 6개입니다. 버전·업데이트 안내 4개, 백업 정책 안내 1개, 전용 런처 아이콘 안내 1개입니다. 버전은 검증한 조합을 유지하며 런처 아이콘과 백업 정책은 후속 작업에서 정리합니다.
- 두 APK를 각각 설치·실행해 올바른 모드 문구와 실제 시스템 영역 배치를 확인했습니다.
- [Mock 실행 화면](docs/screenshots/mock.png) · [실제 연동 모드 실행 화면](docs/screenshots/real.png)
- 개인 설정·빌드 산출물 제외 규칙, Wrapper JAR 포함 및 `gradlew` 실행 권한을 확인했습니다.
- 실물 기기와 API 26·37 런타임은 실행하지 않았습니다. 기능 로직과 자동 기능 테스트는 후속 기능 이슈 범위입니다.
