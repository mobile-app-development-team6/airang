# 인증·가족 프론트엔드 — 이슈 #62

Kotlin·Jetpack Compose로 인증·가족 화면 11개를 구현했습니다. `mockDebug`에서 외부 설정 없이 실행합니다. 실제 인증, 이메일 전송, 다른 기기 간 초대·동기화는 수행하지 않습니다.

## 화면과 연결

| 화면 | Figma 노드 | 구현 |
| --- | --- | --- |
| AU-01 시작 | [154:202](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-202) | 이메일 로그인, Google 체험·취소 |
| AU-02 로그인 | [154:298](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-298) | 이메일·비밀번호, 표시 전환, 오류·재시도 |
| AU-03 회원가입 | [154:361](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-361) | 필수 동의·비밀번호 확인·중복 이메일 |
| AU-04 비밀번호 재설정 | [154:430](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-430) | 요청 전/후, 동일 안내, 60초 재요청 대기 |
| OB-01 가족 연결 | [154:496](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-496) | 생성, 코드 확인 후 가족명·역할 확인, 별도 참여 |
| OB-02 아이 프로필 | [154:569](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-569) | 이름·생년월, 연령 계산, 수정·읽기 전용 |
| OB-03 준비물 | [154:642](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-642) | 다중 선택, 빈 목록으로 건너뛰기, 수정 |
| OB-04 가족 초대 시작 | [154:721](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=154-721) | 초대하거나 바로 홈으로 이동 |
| FM-01 우리 가족 | [155:686](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=155-686) | 아이·구성원·역할·목소리 상태 |
| FM-02 가족 초대 | [155:834](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=155-834) | 역할, 발급·재발급·만료, 복사·OS 공유 |
| MY-01 마이 | [162:2139](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=162-2139) | 가족·아이·준비물 진입, 후속 메뉴 준비 안내 |

화면 ID·노드 ID는 `IdentityScreen`과 기존 `Screen.MY`에 연결했습니다. Figma의 실제 디자인 컨텍스트·스크린샷·오른쪽 설명을 읽고 구현했습니다. 원본 일러스트 11개를 추가하고 기존 버튼·카드·타이포그래피·탐색·모션을 재사용했습니다. SVG의 원본 크기와 해시는 [자산 매핑](auth-family-assets.json)에 기록합니다. 기기의 상태·탐색 영역은 Android가 그립니다.

## 화면 캡처

API 34 전용 에뮬레이터의 로컬 예시입니다. 테스트용 계정·아이·초대 코드이며 실제 계정이나 유효한 서비스 초대가 아닙니다.

| 회원가입 | 아이 프로필 | 마이 |
| :---: | :---: | :---: |
| <img src="screenshots/issue62/AU-03.png" width="210" alt="회원가입과 필수 동의" /> | <img src="screenshots/issue62/OB-02.png" width="210" alt="아이 이름과 생년월" /> | <img src="screenshots/issue62/MY-01.png" width="210" alt="가족과 준비물 설정 진입점" /> |

화면별 캡처: [AU-01](screenshots/issue62/AU-01.png) · [AU-02](screenshots/issue62/AU-02.png) · [AU-03](screenshots/issue62/AU-03.png) · [AU-04](screenshots/issue62/AU-04.png) · [OB-01](screenshots/issue62/OB-01.png) · [OB-02](screenshots/issue62/OB-02.png) · [OB-03](screenshots/issue62/OB-03.png) · [OB-04](screenshots/issue62/OB-04.png) · [FM-01](screenshots/issue62/FM-01.png) · [FM-02](screenshots/issue62/FM-02.png) · [MY-01](screenshots/issue62/MY-01.png).

AU-03·공유창·재실행 캡처는 실제 MainActivity와 시스템 영역을 포함하며, 나머지 화면별 이미지는 Compose 테스트 루트 캡처입니다. 실제 앱의 키보드·시스템 영역은 별도로 확인했습니다.

## 실행과 체험

Android Studio에서 `android/`를 열고 JDK 21, SDK 37, Build Tools 36.0.0, `mockDebug`를 선택합니다. 의존성 추가·버전 변경은 없습니다.

1. 새 설치: 시작 → 이메일로 시작하기 → 회원가입 → 가족 연결.
2. 새 가족: 만들기 → 아이 이름·생년월(`2022-06`) → 준비물 → 초대 또는 AIRANG 시작하기.
3. 초대 참여: 가족이 없는 계정으로 코드 확인 → 가족명·역할 확인 → 참여. 기존 가족의 아이를 새로 만들지 않습니다.
4. 마이에서 아이·준비물을 수정하면 홈 이름·연령과 놀이 조건이 갱신됩니다. 이후 사용자가 고른 놀이 조건은 가족 정보가 바뀌기 전까지 유지됩니다.
5. 마이 아래 **로컬 계정 전환**으로 시작 화면에 돌아갈 수 있습니다. 기존 계정과 기록은 삭제하지 않습니다.

| 개발용 예시 | 용도 |
| --- | --- |
| `caregiver@example.com` | 지우네 가족 관리자 체험 계정 |
| 임의의 12~128자 비밀번호 | 형식만 확인. 입력한 비밀번호와 인증 토큰은 저장하지 않음 |
| `AIR240` | 지우네 조부모 초대 |
| `AIR241` | 지우네 부모 초대 |
| `AIR000` | 이미 만료된 코드 |

예시 코드는 이 기기의 첫 Mock 데이터 생성 후 24시간 동안 유효합니다. 재발급하면 해당 가족의 이전 코드를 모두 무효화합니다. 만료 뒤에는 관리자 계정으로 새 코드를 발급합니다. 공유는 OS 공유창에 **로컬 체험 코드**를 전달하며 실제 초대 URL을 만들지 않습니다. 공유 취소 시 같은 화면을 유지합니다.

새 이메일로 가입할 수 있지만 실제 이메일 소유권이나 비밀번호를 인증하는 기능은 아닙니다. Google 버튼도 확인 팝업 후 별도의 Mock 계정으로 진행합니다. 재설정 요청은 실제 메일을 보내지 않으며, 계정 유무에 관계없이 같은 안내를 보여줍니다. 동의 문서는 팀에서 정식 내용·URL을 확정하기 전까지 로컬 체험 안내를 엽니다.

화면 제목을 길게 누르면 인증·조회·가족·아이·준비물·초대·참여 실패를 다음 해당 요청에 한 번 적용할 수 있습니다. 기존 홈의 놀이·기록 실패 시뮬레이션도 유지합니다.

## 상태·저장·권한

- `IdentityRepository`: 인증·가족 공급자 경계. `MockIdentityRepository`와 `UnconfiguredIdentityRepository`를 분리합니다.
- `IdentityViewModel`: 화면 이동, 제출 잠금, 오류, 초대 미리보기, 설정 진행 상태. 폼과 데이터가 제출 중에 바뀌지 않도록 막습니다.
- `LocalIdentityStorage`: 계정·가족·구성원·초대·재요청 대기시각을 한 JSON 문서로 저장합니다. 저장 실패는 성공으로 표시하지 않고, 손상된 저장소는 덮어쓰지 않습니다.
- `LocalIdentityDraftStorage`: 이메일·동의·아이 입력·준비물·이동 경로를 계정별로 저장합니다. 비밀번호·확인은 메모리에만 남고 프로세스 재시작 시 다시 입력합니다.
- 가족당 아이 1명. 미래 생년월은 막고, 2–6세 밖은 재확인 후 저장합니다. 이름은 최대 40자, 비밀번호는 현재 백엔드 입력 범위를 참고해 12~128자로 제한합니다.
- 가족 관리자만 아이·준비물 수정과 초대 발급이 가능합니다. 부모·조부모는 조회합니다. UI뿐 아니라 Mock Repository에서도 확인합니다.
- 초대 코드를 고치면 이전 미리보기를 폐기합니다. 참여 시 코드를 다시 검증하므로 미리보기 뒤 만료·재발급된 코드도 참여할 수 없습니다. 코드의 역할을 그대로 사용하고 관리자 초대는 만들지 않습니다.
- 프로필·준비물 편집 진입 전에 다시 조회합니다. 조회 실패 시 저장 버튼을 노출하지 않고 재시도를 제공합니다. 편집 중 뒤로 가기는 변경사항 확인을 거칩니다.

### 기존 놀이·기록 보존

이전 설치에서 `airang_records_v1` 또는 `airang_session_v1`이 있으면 기존 자료를 지우거나 복사하지 않고 **지우네 관리자 체험 계정**에 연결합니다. 기존 작성자 `mock-parent`와 저장 파일 이름을 유지합니다.

새 가족의 기록은 가족 ID별 저장소, 진행 중 놀이·초안은 가족+계정 ID별 저장소를 사용합니다. 같은 가족은 기록을 공유하되 작성자만 수정·삭제할 수 있습니다. 새 기록에는 로그인한 작성자와 저장 당시 아이 이름을 넣고, 과거 기록을 수정할 때는 원래 메타데이터를 유지합니다. 계정 전환 시 해당 가족의 ViewModel을 정리하고 다음 계정의 상태를 불러옵니다.

## 실제 연동 전에 맞출 계약

이번 이슈는 프론트엔드 Mock 범위이며 백엔드 코드를 변경하지 않았습니다. 작업 기준 `develop`의 구현과 Figma 사이에 다음 차이가 있습니다.

| 항목 | Figma·이번 Mock | 현재 백엔드에서 확인한 형태 | 연동 전 결정 |
| --- | --- | --- | --- |
| 인증 | 이메일·Google, 최초 구성의 Firebase 계획 | 자체 이메일·비밀번호와 액세스/리프레시 토큰 | Firebase와 서버 인증의 역할, Google 인증 계약 |
| 가입 | 이메일·비밀번호·동의 | 추가 `displayName` 필수 | 프로필 수집 시점과 동의 버전 전달 |
| 아이 생일 | 생년월만 수집 | `birthDate` 일자 필수 | 생년월 저장 계약. 임의의 날짜를 만들어 전송하지 않음 |
| 가족 역할 | 관리자·부모·조부모 | `owner`·`member` | 관리 권한과 가족 관계/호칭 분리 |
| 초대 | 짧은 코드·역할 미리보기·재발급 | 43자 토큰, 수락 API | 코드/링크 형식, 미리보기, 역할, 만료·폐기 정책 |
| 약관·메일 | 문서 연결 및 발송 상태 UI | 이번 Android에서 연결하지 않음 | 정식 문서 URL, 인증·재설정 제공자 |

위 차이를 이유로 Mock을 실제 인증으로 간주하지 않습니다. `realDebug`는 연결 안내만 표시하고 Mock 계정·가족·기록으로 대체하지 않습니다.

## 검증

```sh
./android/gradlew -p android :app:assembleMockDebug :app:assembleRealDebug :app:assembleMockDebugAndroidTest
./android/gradlew -p android :app:testMockDebugUnitTest :app:lintMockDebug :app:lintRealDebug
adb install -r android/app/build/outputs/apk/mock/debug/app-mock-debug.apk
adb install -r android/app/build/outputs/apk/androidTest/mock/debug/app-mock-debug-androidTest.apk
adb shell am instrument -w -r com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

기존 개인 데이터가 없는 전용 에뮬레이터를 사용합니다. 테스트 계정·파일은 임의의 `identity_test_...` 이름으로 분리하고 테스트 후 정리합니다. 전체 실행에는 기존 놀이·기록·모션 테스트도 포함됩니다.

2026-11-13, macOS / JDK 21 / Pixel 5 API 34 ARM64, 개인 자료가 없는 임시 AVD에서 확인했습니다.

| 검증 | 결과 |
| --- | --- |
| Mock·Real Debug와 AndroidTest APK | 빌드 통과 |
| JVM 단위 테스트 | 35개 통과: 기존 11개 + 인증·가족·작성자 권한 24개 |
| 기본 화면 기기 테스트 | 43개 통과: 기존 놀이·기록·모션 31개 + 인증·가족·저장 12개 |
| 320dp · 글자 150% | 인증·가족·저장 11개 통과, 추가한 긴 이름 회귀 1개 통과 |
| 640×320dp 가로 · 글자 150% | 가족 생성·초대 참여·Google 실패/취소 흐름 3개 통과 |
| 시스템 animator_duration_scale=0 | 가입→가족→홈·마이 흐름 1개 통과 |
| Lint (Mock·Real 각각) | 오류 0개, 경고 18개 |
| Figma SVG | 신규 11개 원본 크기·SHA-256 일치, 기존 45개 파일 변경 없음 |

Lint 경고는 기존 16개와 새 로컬 저장의 UseKtx 제안 2개입니다. 총 항목은 GradleDependency 6, UseKtx 6, NewerVersionAvailable 2, AndroidGradlePluginVersion·ModifierParameter·DataExtractionRules·MissingApplicationIcon 각 1개입니다. 의존성 업그레이드나 앱 아이콘 교체는 이번 범위에 포함하지 않았습니다.

실제 MainActivity에서는 시작·가입·로그인·가족 화면, [강제 종료 후 이메일 복원과 비밀번호 초기화](screenshots/issue62/signup-restored.png), 초대 화면·코드·세션 복원, [Android 공유창](screenshots/issue62/share.png)과 취소 후 코드 유지, [Real 모드 연결 안내](screenshots/issue62/real.png)를 확인했습니다. 다른 앱으로 메시지를 전송하지 않았습니다. [작은 화면의 준비물](screenshots/issue62/supplies-small-font150.png)과 [긴 이름의 홈 헤더](screenshots/issue62/long-name-small.png)도 확인했습니다.

단위·기기 테스트는 중복 가입/제출, 실패 후 입력 유지, 재시작 시 비밀번호 미저장, 읽기 실패 시 저장 차단, 대상 연령 재확인, 초대 확인과 참여 분리·만료·폐기, 관리자/부모/조부모 권한, 계정 전환과 가족별 기록 분리, 작성자 위조·타인 기록 수정/삭제 차단을 포함합니다.

작은 화면 검증은 `adb shell wm size 880x1760`, 기본 density 440, `adb shell settings put system font_scale 1.5`로 실행했습니다. 가로는 `wm size 1760x880`을 사용했습니다. 종료 전에 `wm size reset`과 글자 배율 1.0으로 복원하고 이번에 만든 임시 에뮬레이터를 종료했습니다. 기존 사용자 AVD의 데이터·설정은 변경하지 않았습니다.

미검증 범위: 실물 기기, API 26·37 런타임, 실제 TalkBack 음성 탐색 전체 흐름, 실제 Firebase·Google·메일·서버 연동. 실제 연동과 MY-02~05·목소리 등록·동화·나들이는 후속 이슈입니다.
