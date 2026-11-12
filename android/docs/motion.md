# 애니메이션·성능 보완 — 이슈 #9

기존 로컬 앱의 모션을 `feature/9-motion-readme`에 이관했습니다. #7의 상태 관리·타이머·저장 형식은 그대로 사용하며, 함께하기의 세 카드는 동일한 비중을 유지합니다.

## 디자인과 동작

Figma HM-01(`155:426`), HM-02(`155:550`), PL-06(`156:1089`)의 모션 컨텍스트에는 키프레임이 없습니다. 아래 모션은 Figma 타이밍을 복제한 것이 아니라 사용자의 요청으로 앞서 만든 로컬 앱의 연출입니다. 기존 원본 SVG 45개의 해시·크기를 확인했으며 자산을 수정하지 않았습니다.

| 동작 | 효과 | 기본 시간 |
| --- | --- | --- |
| 앱 진입 | 하트 등장 → AIRANG 글자 순차 등장 → 문구 → 본문으로 페이드 | 1,700ms |
| 화면 이동 | 들어오는 본문의 페이드·8dp 이동 | 260ms |
| 스크롤 | 실제 보이는 영역에 들어온 카드가 18dp 올라오며 등장 | 420ms |
| 홈 | 소개·놀이 카드·바로가기의 등장 시차 | 0 / 70 / 140ms |
| 버튼·클릭 가능한 카드 | 누르는 동안 97.5%로 축소 | 160ms |
| 조건·반응 | 선택 배경색 전환 | 160ms |
| 기록 완료 | 완료 카드가 96%에서 100%로 등장 | 420ms |

오프닝에서 화면 탭·건너뛰기·뒤로 가기를 사용하면 즉시 본문으로 이동합니다. 가려진 본문의 터치·접근성 노드·키보드 포커스는 차단합니다. 화면 복원과 백그라운드 복귀 시 오프닝을 반복하지 않으며 저장된 화면·초안을 바꾸지 않습니다.

실제 스크롤 영역은 고정 버튼·하단 탭·시스템 영역을 제외합니다. 카드의 일부가 들어오면 한 번 재생하고, 도중에 화면 밖으로 나가도 최종 상태까지 완료합니다. 레이아웃 높이와 스크롤 위치는 바뀌지 않습니다. 추천·기록의 기존 ID 키와 화면별 저장 상태를 사용합니다.

시스템 애니메이터 배율 0 또는 TalkBack 터치 탐색이 켜져 있으면 추가 모션을 생략합니다. 실행 중 설정이 바뀌어도 콘텐츠가 반투명 상태로 남지 않으며 관찰자는 종료 시 해제합니다. 로고는 고정 크기 그래픽으로 표시하고 설명·건너뛰기는 글자 확대를 따릅니다. 낮은 가로 창에서는 하트와 로고를 가로로 배치합니다.

## 구현과 비용 감소

- `ui/AirangLaunch.kt`: 단일 타임라인, 건너뛰기, 숨겨진 본문 입력 차단, 본문 한 번만 구성. 정적인 배경 그라데이션과 작은 하트 주변 빛을 재사용합니다.
- `ui/AirangMotion.kt`: 등장·누름·화면 이동, 모션 설정 관찰. 오프닝에 가려진 **현재 보이는 카드**는 애니메이션 없이 준비합니다. 아직 화면 아래에 있는 카드는 이후 첫 스크롤에서 등장합니다. 오프닝 상태는 `compositionLocalOf`로 전달해 이를 읽는 모션 컴포넌트만 갱신합니다. [Compose의 상태 전달 범위](https://developer.android.com/develop/ui/compose/compositionlocal#create-a-compositionlocal)를 따릅니다.
- `ui/DesignSystem.kt`: 공통 버튼·카드·선택 영역 적용. 클릭할 수 없는 카드에는 누름 애니메이션 레이어를 만들지 않습니다.
- `ui/SvgPictures.kt`: 기존 백그라운드 SVG 로딩, 그림 명령 64개·렌더링 결과 8MiB 캐시를 재사용합니다.
- `ui/AirangApp.kt`: 화면별 상태 보관 안에 진입 효과를 적용하고 실제 스크롤 영역을 전달합니다. 나가는 화면을 복제하지 않습니다.

`ui/`는 `app/src/main/java/com/airang/app/` 아래입니다. 기존에 전이 의존성으로 쓰던 Compose Animation을 직접 사용하는 관계를 명시해 `androidx.compose.animation:animation:1.10.4`로 고정했습니다. 외부 애니메이션 엔진·영상 재생·새 이미지 의존성은 추가하지 않았습니다.

## 확인한 화면

[오프닝](screenshots/issue9/opening.png) · [중간 프레임](screenshots/issue9/opening-middle.png) · [완성 프레임](screenshots/issue9/opening-end.png) · [홈](screenshots/issue9/home.png) · [함께하기](screenshots/issue9/together.png)

[320dp·큰 글자 오프닝](screenshots/issue9/large-opening.png) · [큰 글자 홈](screenshots/issue9/large-home.png) · [큰 글자 함께하기](screenshots/issue9/large-together.png) · [가로·큰 글자 오프닝](screenshots/issue9/landscape-opening.png)

[타이머 복원](screenshots/issue9/timer-restored.png) · [빈 시간·메모 복원](screenshots/issue9/draft-restored.png) · [저장 기록 복원](screenshots/issue9/record-restored.png)

캡처는 검증용 데이터로 구성한 화면입니다. 프로세스 검증 캡처에는 시스템 영역도 포함됩니다. 화면 아래 콘텐츠는 스크롤로 접근합니다. 일부 버튼의 회색은 테스트 클릭 직후의 기본 눌림 효과입니다.

## 검증

검증 날짜: 2026-11-12. JDK 21 / Pixel 5 API 34 / 1080×2340·440dpi.

- Mock·Real Debug 및 AndroidTest APK 빌드 성공.
- JVM 테스트 11개 통과.
- 기본 기기 테스트 31개 통과: 기존 15 + 오프닝 9 + 모션 5 + 실제 테마·앱·초안 통합 2.
- 320dp 세로·글자 150%에서 오프닝·홈·놀이·기록 17개 통과.
- 640×320dp 가로·글자 150%에서 오프닝과 전체 놀이·기록 흐름 12개 통과.
- 실제 시스템 애니메이터 배율 0에서 홈·놀이·기록·오프닝 생략 통합 테스트 8개 통과.
- 실제 MainActivity의 프로세스 종료·재실행 후 일시정지 타이머, 빈 시간 입력·메모 초안, 저장 완료·상세 복원과 원래 62초 시간 보존을 확인했습니다. 시스템 사진 선택기 취소도 입력을 유지합니다.
- Real 모드의 오프닝 이후에도 실제 연동 설정 안내를 표시하는 것을 확인했습니다. [캡처](screenshots/issue9/real.png)
- Lint 각 모드 오류 0개·경고 16개. 버전 안내 9개, Modifier 순서·백업 정책·런처 아이콘 각 1개, KTX 사용 권장 4개입니다.

테스트는 실제 중간 프레임 픽셀, 빠른 스크롤, 재생 중 복원·모션 끄기, 오프닝 아래 본문 단일 구성 및 관련 없는 본문의 재구성 방지, 입력 차단, 초안 유지와 62초 원래 시간 보존을 확인합니다. 임의 이름의 별도 SharedPreferences를 사용하며 기기 테스트 후 기존 앱과 기기 설정을 복원합니다.

## 실행·재현

환경 설정은 [Android README](../README.md)를 따릅니다. 아래는 `android/` 기준입니다.

```sh
./gradlew :app:assembleMockDebug :app:assembleRealDebug :app:assembleMockDebugAndroidTest
./gradlew :app:testMockDebugUnitTest :app:lintMockDebug :app:lintRealDebug
adb install -r app/build/outputs/apk/mock/debug/app-mock-debug.apk
adb install -r app/build/outputs/apk/androidTest/mock/debug/app-mock-debug-androidTest.apk
adb shell am instrument -w com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

모션 중간 프레임 테스트는 Compose 테스트 시계만 1×로 고정합니다. 실제 설정 연동은 별도로 배율 0에서 확인합니다. Gradle의 `connectedMockDebugAndroidTest`는 애니메이션을 끄고 앱 설치·제거를 관리하므로 화면 모션 확인과 개인 기록이 있는 기기는 위 직접 설치 방식을 사용합니다.

```sh
adb shell settings get global animator_duration_scale
adb shell settings put global animator_duration_scale 0
# 앱과 테스트를 확인한 뒤 위에서 기록한 원래 값을 복원
```

실물 기기·최적화된 Release 성능, API 26·37 런타임, 실제 TalkBack 음성 탐색 전체 흐름과 글자 200%는 미검증입니다. 에뮬레이터 결과와 기능 테스트 통과를 실제 기기 60fps 보장으로 해석하지 않습니다.

프로세스·성능 검증 전 원래 APK와 두 저장소의 XML·백업 파일을 보관했고, 종료 후 바이트 단위로 동일하게 복원했습니다.

## 시작 성능 측정

이관 직후 APK와 추가 최적화 APK를 같은 기기에서 교차 설치했습니다. 각 설치 후 예열 1회를 제외하고, 전/후/후/전 순서에서 APK·녹화 여부 조합마다 새 프로세스 시작 4회씩 측정했습니다. `am start -W` 반환 뒤 3초에 `dumpsys gfxinfo ... framestats`를 수집했습니다. 녹화는 720×1560·5Mbps입니다.

유효한 `Flags == 0` 프레임의 `FrameCompleted − IntendedVsync`를 사용합니다. 아래 표는 실행별 통계의 중앙값이며, GPU 대기열·시작 비용이 포함되어 FPS의 역수나 실제 기기의 프레임 유지율이 아닙니다. 50ms 초과 비율은 이 측정의 고정 임계치이며 Android의 공식 jank 판정과 다릅니다.

### 기존 에뮬레이터 — SwiftShader

| 코드 | 녹화 | 프레임 지연 중앙값 | p95 | 50ms 초과 | 첫 화면 TotalTime |
| --- | --- | --- | --- | --- | --- |
| 이관 직후 | 없음 | 95.1ms | 293.75ms | 98.69% | 1105.5ms |
| 이관 직후 | 있음 | 106.34ms | 272.12ms | 96.91% | 1536.5ms |
| 추가 보완 | 없음 | 99.17ms | 228.44ms | 97.67% | 972.0ms |
| 추가 보완 | 있음 | 111.0ms | 263.01ms | 97.22% | 1619.0ms |

### 별도 임시 기기 — Apple M4 GPU

| 코드 | 녹화 | 프레임 지연 중앙값 | p95 | 50ms 초과 | 첫 화면 TotalTime |
| --- | --- | --- | --- | --- | --- |
| 이관 직후 | 없음 | 19.59ms | 24.29ms | 0.0% | 527.5ms |
| 이관 직후 | 있음 | 20.41ms | 23.81ms | 0.0% | 563.5ms |
| 추가 보완 | 없음 | 19.68ms | 25.27ms | 1.1% | 534.5ms |
| 추가 보완 | 있음 | 20.58ms | 25.52ms | 1.1% | 580.5ms |

소프트웨어 그래픽의 녹화 없는 표본에서 p95는 293.75→228.44ms, 첫 화면은 1105.5→972ms로 줄었습니다. 중앙값은 개선되지 않았고 녹화 중 첫 화면은 느려졌습니다. GPU에서는 전후 중앙값이 비슷하며 모든 지표가 개선되지 않았습니다. 따라서 전체 성능 향상이나 60fps 달성을 주장하지 않습니다.

`TotalTime`은 첫 Activity 표시 시간이며 오프닝 완료 시간이 아닙니다. GPU 비교는 같은 API·해상도·밀도의 별도 임시 AVD에서 실행했고, 각 환경 안에서 APK를 비교했습니다. 두 환경의 차이를 코드 개선량으로 해석하면 안 됩니다. 기존 사용자의 AVD 설정은 변경하지 않았으며 임시 기기는 종료했습니다.

[소프트웨어 측정 원자료 요약](performance/startup-software.json) · [GPU 측정 원자료 요약](performance/startup-gpu.json)

JSON에는 비교한 APK 해시, 소스 커밋, 환경과 실행별 결과가 있습니다. 기능 이관 커밋과 최종 보완 커밋을 각각 빌드한 뒤 같은 기기에서 아래 방식으로 비교할 수 있습니다.

```sh
adb install -r 비교할-mock-debug.apk
# 설치마다 예열 1회를 별도로 실행하고 제외
adb shell am force-stop com.airang.app.mock
adb shell am start -W -n com.airang.app.mock/com.airang.app.MainActivity
# 반환 후 3초 뒤 수집
adb shell dumpsys gfxinfo com.airang.app.mock framestats > frames.txt
```

[GPU 기기의 실제 앱 진입 영상](motion/opening-gpu.mp4)은 시작 대기와 홈 정지 구간을 포함합니다. 공유 호환성을 위해 고정 60fps로 변환했으며 필요한 프레임은 반복했고 중간 움직임을 합성하지 않았습니다. 영상의 FPS는 앱의 실제 FPS를 뜻하지 않습니다. 전체 디코딩과 시작·중간·종료 화면을 확인했습니다.

참고: [Android의 gfxinfo 안내](https://developer.android.com/tools/dumpsys#gfxinfo), [Android Emulator 그래픽 가속 설정](https://developer.android.com/studio/run/emulator-acceleration#accel-graphics). 개발 시 지원되는 환경에서는 Graphics의 Automatic/Hardware 설정을 사용해 비교할 수 있습니다.
