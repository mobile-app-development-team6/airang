# 놀이·성장 기록 흐름 — 이슈 #7

> 이 문서는 #7 완료 시점의 기록입니다. 이후 추가된 애니메이션과 최신 검증은 [이슈 #9 모션 문서](motion.md)를 참고하세요.

홈·함께하기에서 시작한 놀이를 타이머로 진행하고, 반응 기록을 저장해 기록 목록·상세에서 조회·수정·삭제할 수 있습니다. 기존 로컬 구현과 #3 공통 기반을 재사용했으며, 신규 의존성이나 실제 백엔드 연동은 추가하지 않았습니다.

## 화면과 Figma 연결

기준은 [Figma 화면설계서](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=167-2272)입니다. 아래 8개 화면은 각각 디자인 컨텍스트·스크린샷과 오른쪽 설명을 읽고 구현 캡처와 비교했습니다. 코드의 `Screen.specId/nodeId` 및 루트 `screen_화면ID` 태그로 화면을 추적합니다.

| 화면 | 화면 노드 / 오른쪽 설명 노드 | Compose 함수 | 주요 동작 |
| --- | --- | --- | --- |
| PL-01 놀이 조건 | `156:680` / `156:760` | `ConditionsScreen` | 시간·상태·공간·준비물, 조건 복원 |
| PL-02 놀이 추천 | `156:780` / `156:831` | `RecommendationsScreen` | 필터·추천·다시 추천, 빈 결과·실패·기존 결과 유지 |
| PL-03 놀이 상세 | `156:852` / `156:912` | `PlayDetailScreen` | 준비물·단계·보호자 팁, 시작·기존 놀이 이어 하기 |
| PL-04 놀이 진행 | `156:932` / `156:974` | `TimerScreen` | 단계 이동, 일시정지·재개·종료·중단 확인 |
| PL-05 놀이 기록 | `156:995` / `156:1069` | `ReflectionScreen` | 필수 반응·시간, 메모·사진, 실패 시 입력 유지 |
| PL-06 놀이 기록 완료 | `156:1089` / `156:1155` | `CompleteScreen` | 기본 이야기와 저장한 기록 상세 진입 |
| RC-01 성장 기록 | `162:1740` / `162:1861` | `RecordsScreen` | 최신순·날짜별 목록·유형 필터·집계 |
| RC-02 기록 상세 | `162:1881` / `162:1932` | `RecordDetailScreen` | 반응·시간·메모·사진, 수정·삭제 확인 |

놀이 화면은 `ui/PlayScreens.kt`, 완료·기록 화면은 `ui/RecordScreens.kt`, 연결과 고정 버튼·대화상자는 `ui/AirangApp.kt`, 상태와 저장 흐름은 `AirangViewModel.kt`에 있습니다. 공통 색·글꼴·버튼·카드·입력·상태 안내는 `DesignSystem.kt`를 그대로 사용합니다.

뒤로 아이콘·추천 컵 그림 등 원본 SVG 8개를 추가해 총 45개를 사용합니다. [자산별 SHA-256·원본 크기](figma-assets.json), [배치 인스턴스 목록](figma-illustration-instances.json)을 유지했습니다. 24px 마스터를 대체해 그리지 않고 기존의 40/44/72/88/104/128dp 배치 인스턴스 자산을 재사용합니다. 컵 그림은 원본 96×86, 상세 그림은 72dp, 완료 기록 그림은 104dp, 기록 상세 그림은 88dp 슬롯에 연결했습니다. 그림 내부 비율은 유지합니다.

Figma의 가짜 상태바·기기 프레임은 그리지 않으며 Android 시스템 인셋을 사용합니다. 작은 화면과 큰 글자에서는 내용 높이가 늘어나고 스크롤됩니다. 주요 버튼은 최소 48dp 터치 영역을 사용합니다. 예시 날짜·시간·기록 수·메모는 로컬 데이터로 바뀝니다. 실제 AI와 서버 동기화가 없으므로 ‘기본 이야기’와 ‘기기 저장’으로 표시하며 동기화 대기로 오인시키지 않습니다.

## 상태·저장 정책

- `MockRepository`와 기존 기록 ID를 사용해 저장 중 버튼을 잠그고 연속 요청·재시도의 중복 저장을 방지합니다. 실패하면 반응·시간·메모·사진과 초안 ID가 유지됩니다.
- `SystemClock.elapsedRealtime` 기반으로 일시정지 구간을 제외합니다. 같은 부팅의 배경 시간은 실행 중인 타이머에 포함하며, `onStop`과 진행 중 약 10초마다 누적 시간을 기록합니다. 재부팅은 마지막 체크포인트에서 정지 상태로 복구합니다. 시간 종료가 자동 저장을 발생시키지 않습니다.
- 화면·조건·초안·선택 놀이·기록 ID·조건 화면 진입 위치·기록 필터를 복원합니다. 초안의 `finished` 값으로 놀이 종료와 입력 시간의 빈 값을 구분해, 시간을 지운 초안도 타이머 대신 작성 화면으로 복원합니다.
- 기존 `airang_records_v1`, `airang_session_v1` 이름과 필드를 유지했습니다. 새 선택 필드가 없는 JSON은 기본값을 사용하며, 이전 작성 화면의 초안은 종료 상태를 추론해 읽습니다. 손상된 기록 JSON은 오류로 전달하고 덮어쓰지 않습니다.
- 기록 변경 시작 시 이전 목록 조회를 취소하고 요청 버전을 확인합니다. 늦은 응답이 저장한 기록을 지우거나 삭제한 기록을 되살리지 않습니다. 추천도 조건 변경·재요청 전 결과가 덮어쓰지 못하도록 구분합니다.
- 수정 시 기록 ID·제목·생성 일시·작성자·아이 정보를 보존합니다. 분 단위를 바꾸지 않았다면 원래 초 단위 시간을 유지합니다. 재실행 직후 목록이 아직 로드되지 않았을 때도 기존 기록을 먼저 조회합니다.
- 다른 초안이 있는 상태에서 기록 수정을 누르면 이어 쓰기 또는 버린 뒤 수정을 선택합니다. Mock 작성자만 수정·삭제하며 삭제 확인창에 대상 제목을 표시합니다. 실제 서비스의 권한 검증은 향후 서버 연동 범위입니다.
- 사진은 Android 문서 선택기로 선택하고 읽기 권한을 유지합니다. 취소는 기존 입력을 변경하지 않습니다. 미리보기는 백그라운드에서 축소 디코딩하며 로딩·읽기 실패를 구분하고 사진 없이도 저장할 수 있습니다.
- `TemplateStoryProvider`는 기록된 사실과 메모만으로 짧은 기본 이야기를 만듭니다. 실제 AI나 음성 공급자에 연결하지 않습니다.

동화·나들이·마이·직접 기억 작성·주간 리포트·찜 목록·프로필·알림은 준비 안내입니다. 브랜드 오프닝과 스크롤·상호작용 모션은 이번 이슈에 포함하지 않았습니다.

## 검증 결과

2026-11-12 / macOS / JDK 21 / Pixel 5 Android 14(API 34), 기본 1080×2340·440dpi에서 확인했습니다.

| 항목 | 결과 |
| --- | --- |
| Mock·Real Debug / AndroidTest APK | 빌드 성공 |
| JVM 테스트 | 11개 통과: 기존 Repository 6, 타이머·입력 4, 기본 이야기 1 |
| 기본 기기 테스트 | 15개 통과: 홈 회귀 3, 실제 저장소·이전 데이터 호환 4, 놀이·기록 UI 흐름 3, 상태·경쟁 응답·메타데이터 5 |
| 작은 화면·큰 글자 | 880×1760·440dpi(320dp), 글자 150%에서 놀이·기록 및 홈 UI 6개 통과 |
| Lint | 각 모드 오류 0개·경고 15개 |
| 프로세스 종료·재실행 | 실제 MainActivity에서 일시정지 `01:02`, 시간 입력이 빈 초안·메모, 저장 완료·상세 복원 확인 |
| 시스템 사진 선택기 | 실제 선택기 진입 후 취소해도 초안 입력 유지 확인 |
| 저장 정확성 | 실제 Activity에서 저장한 기록 1개, 입력 분을 유지한 원래 진행 시간 62초 보존 확인 |
| Real 모드 | 설정 안내 표시, Mock 화면으로 대체되지 않음 |
| 디자인 자산 | 원본 SVG 45개의 비어 있지 않은 파일·SHA-256·루트 크기 확인 |

UI 흐름 테스트는 홈 → 함께하기 → 조건 → 추천 → 상세 → 타이머 → 저장 실패 → 복원·재시도 → 완료 → 상세 → 수정 → 목록·필터·홈 집계 → 삭제 취소·완료를 실행했습니다. 초안 보관·재개·버리기, 읽을 수 없는 사진과 사진 제거, 초기 추천 실패·재추천 실패·빈 결과도 확인했습니다. 시간 계산을 정확하게 비교하는 테스트는 주입한 단조 시계를 사용합니다.

프로세스 검증은 실제 앱에 별도 검증 데이터를 사용했습니다. 검증 전 APK와 관련 저장 파일을 백업했고, 완료 후 원본 APK와 저장 파일·백업 파일의 바이트 일치를 확인해 복원했습니다. 자동 테스트는 임의 이름의 별도 SharedPreferences만 사용합니다. 원래 실행 중이던 에뮬레이터와 기존 화면·글자 설정도 유지했습니다.

Lint 경고는 버전·업데이트 안내 8개, Modifier 인자 순서 1개, 백업 정책 1개, 전용 런처 아이콘 1개, KTX 사용 권장 4개입니다. 검증한 의존성을 유지하며 백업 정책·런처 아이콘은 출시 준비에서 정리합니다.

실행하지 않은 검증: 실물 기기, API 26·37 런타임, 기기 실제 재부팅, 태블릿·가로 화면·글자 200%·TalkBack, Release 빌드, 사진 공급자별 실제 선택·권한 회수·원본 삭제, Firebase·NestJS·실제 AI·음성·다기기 동기화. 재부팅 번호 변경 로직과 사진 읽기 실패는 테스트했습니다.

## 화면 확인

아래 기본·확대 캡처는 Compose 테스트의 앱 영역이며 검증용 데이터입니다. 실제 프로세스 검증 이미지는 시스템 영역을 포함합니다. 일부 버튼의 회색은 테스트 클릭 직후의 눌림 효과입니다.

| 화면 | 기본 캡처 |
| --- | --- |
| PL-01 조건 | [보기](screenshots/issue7/PL-01.png) |
| PL-02 추천 | [보기](screenshots/issue7/PL-02.png) |
| PL-03 상세 | [보기](screenshots/issue7/PL-03.png) |
| PL-04 타이머 | [보기](screenshots/issue7/PL-04.png) |
| PL-05 반응 기록 | [보기](screenshots/issue7/PL-05.png) |
| PL-06 완료 | [보기](screenshots/issue7/PL-06.png) |
| RC-01 목록 | [보기](screenshots/issue7/RC-01.png) |
| RC-02 상세 | [보기](screenshots/issue7/RC-02.png) |

[추천 없음](screenshots/issue7/PL-02-empty.png) · [저장 실패·입력 유지](screenshots/issue7/PL-05-save-error.png) · [큰 글자 조건](screenshots/issue7/large-PL-01.png) · [큰 글자 추천](screenshots/issue7/large-PL-02.png) · [큰 글자 타이머](screenshots/issue7/large-PL-04.png) · [큰 글자 저장 실패](screenshots/issue7/large-PL-05-save-error.png)

[프로세스 재시작 후 타이머](screenshots/issue7/timer-restored.png) · [빈 시간·메모 복원](screenshots/issue7/draft-restored.png) · [시스템 사진 선택기](screenshots/issue7/photo-picker.png) · [저장 기록 복원](screenshots/issue7/record-restored.png) · [Real 화면](screenshots/issue7/real.png)

## 검증 재현

JDK·SDK 설정 및 APK 설치는 [Android README](../README.md)를 따릅니다. 저장된 개인 기록이 있다면 `adb install -r`을 사용하거나 전용 에뮬레이터에서 검증합니다. 아래 명령은 `android/` 기준이며, 여러 기기가 있으면 `adb -s 기기ID`를 사용합니다.

```sh
./gradlew :app:assembleMockDebug :app:assembleRealDebug :app:assembleMockDebugAndroidTest
./gradlew :app:testMockDebugUnitTest :app:lintMockDebug :app:lintRealDebug
adb install -r app/build/outputs/apk/mock/debug/app-mock-debug.apk
adb install -r app/build/outputs/apk/androidTest/mock/debug/app-mock-debug-androidTest.apk
adb shell am instrument -w com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

작은 화면은 먼저 기존 `wm size`, `wm density`, `font_scale` 값을 기록하고 적용합니다. 이번 검증은 440dpi 기준입니다.

```sh
adb shell wm size
adb shell wm density
adb shell settings get system font_scale
adb shell wm size 880x1760
adb shell settings put system font_scale 1.5
adb shell am instrument -w -e class com.airang.app.PlayRecordFlowTest,com.airang.app.HomeTogetherTest com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

이후 원래 크기 override·글자 설정으로 복원합니다. 원래 override가 없고 글자 설정이 `null`이었다면 `adb shell wm size reset`, `adb shell settings delete system font_scale`을 사용합니다. 원래 글자 설정이 `1.0`이었다면 `adb shell settings put system font_scale 1.0`으로 돌립니다.

`PlayRecordFlowTest`는 `files/issue7-screenshots/`에 캡처를 남깁니다. 예: `adb exec-out run-as com.airang.app.mock cat files/issue7-screenshots/PL-01.png > PL-01.png`.

실제 프로세스 복원은 전용 기기에서 놀이를 일시정지하거나 기록 작성·저장을 한 뒤 홈 버튼으로 배경에 보내고, `adb shell am force-stop com.airang.app.mock` 후 `adb shell am start -n com.airang.app.mock/com.airang.app.MainActivity`로 확인합니다.

## 다음 작업

브랜드 오프닝·스크롤 등장·상호작용 애니메이션을 이관하고 프레임 성능·접근성·사용성을 검증합니다. 이후 인증·가족 → 동화·목소리 → 나들이 → 나머지 기록·설정을 확장합니다.
