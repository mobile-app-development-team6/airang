# 공통 기반 및 홈·함께하기 — 이슈 #3

이 문서는 이슈 #3 완료 시점의 범위와 검증 기록입니다. 현재 구현은 [이슈 #7 놀이·기록 문서](play-record.md)를 함께 확인하세요.

기존 로컬 앱의 UI·데이터 코드를 팀 저장소에 옮겼습니다. 현재 기능 범위는 HM-01·HM-02와 네 개의 탭입니다. 놀이·기록 상세 화면과 브랜드·스크롤 애니메이션은 다음 두 이슈에서 연결합니다.

## 디자인과 코드 연결

기준은 [화면설계서 목차](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=167-2272), [승인 홈·놀이 디자인](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=141-2), 화면설계서 페이지 `1:2`, 공통 컴포넌트 페이지 `1:3`입니다. HM-01·02의 디자인 컨텍스트·스크린샷과 기존 구현을 함께 확인했습니다.

| 대상 | Figma 화면 | 코드 (`app/src/main/java/com/airang/app/` 기준) | 현재 동작 |
| --- | --- | --- | --- |
| HM-01 | [홈 · 155:426](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=155-426) | `ui/HomeScreens.kt` → `HomeScreen` | 샘플 가족, 놀이 안내, 바로가기, 주간 활동, 동화 안내 |
| HM-02 | [함께하기 · 155:550](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=155-550) | `ui/HomeScreens.kt` → `TogetherScreen` | 놀이·동화·나들이에 동일한 카드 구조와 그림 크기 적용 |
| 공통 UI | `1:3` | `ui/DesignSystem.kt`, `ui/SvgPictures.kt` | 색상·간격·한글 글꼴, 버튼·카드·입력·선택·상태 안내, 원본 SVG 렌더링 |
| 화면 틀·탭 | 홈·함께하기·기록·마이 | `ui/AirangApp.kt`, `MainActivity.kt` | 시스템 인셋, 탭 선택·스크롤 상태, 뒤로가기, 준비 화면 |
| 화면 상태 | HM-01·HM-02 | `AirangViewModel.kt` | 로딩·빈 결과·실패·재시도, 탭 복원, 기존 입력 유지 |
| Mock·로컬 저장 | 프론트 개발용 | `data/`, `domain/Models.kt` | Repository 분리, 기록·세션 영속화, 중복 저장 방지 |

HM-02는 사용자 요청에 따라 Figma의 놀이 강조 구성보다 **세 기능의 비중을 동일하게 맞춘 최신 로컬 디자인**을 우선합니다. 세 카드 모두 동일한 패딩·텍스트 계층·40dp 그림·전체 영역 클릭을 사용합니다. 기본 글자 크기에서 카드 높이가 같고, 글자가 커지면 내용에 맞춰 늘어납니다.

연보라 색상·채워진 그림·은은한 그라데이션을 유지했습니다. SVG 37개는 원본을 변경하지 않았으며 [해시·크기 목록](figma-assets.json), [그림 인스턴스 ID](figma-illustration-instances.json)로 추적합니다. 큰 그림은 크기에 맞는 Figma 배치 인스턴스 자산을 재사용합니다. Noto Sans KR과 OFL 라이선스는 `app/src/main/res/font/`, `app/src/main/assets/licenses/`에 포함했습니다.

## 상태와 데이터 경계

- `mockDebug`: 외부 설정 없이 실행. 상단 ‘로컬’ 표시, 샘플 가족 ‘지우 · 4세’, 정적 놀이 카탈로그와 기기 저장소 사용.
- `realDebug`: 실제 연동 설정 안내만 표시. `UnconfiguredRealRepository`의 호출은 실패하며 Mock으로 전환하지 않음.
- 신규 설치 시 기록은 비어 있으며 자동으로 가짜 가족 기록을 넣지 않음. 홈의 이번 주 요약은 기기에 저장된 기록을 조회함. 동화 집계는 미연결로 0편.
- 홈은 로딩 → 빈 상태·요약 또는 실패 → 재시도를 지원함. 실패 시 기존 데이터를 덮어쓰지 않음.
- 저장소 이름 `airang_records_v1`, `airang_session_v1`과 JSON 형식을 유지해 기존 기록·조건·초안을 보존함. 기록 조회의 손상된 JSON은 오류로 전달함.
- 지원하는 루트 탭만 복원하고 상세 화면에서 복원되면 홈으로 이동함. 탭 변경 시 기존 조건·초안·선택 놀이·기록 ID를 유지함. 재부팅 후 실행 중 타이머는 마지막 누적값으로 일시정지 상태를 복원함.
- 놀이 시작·이어서 하기·동화·나들이·프로필·알림은 준비 중 안내. 기록·마이는 준비 화면과 홈 복귀만 지원함. 저장소 CRUD 및 타이머 모델을 포함하지만 이번 화면에서 기록을 생성하거나 상세 흐름을 진행하지는 않음.

## 검증 결과

2026-11-12 / macOS / JDK 21 / Pixel 5 Android 14(API 34), 기본 해상도 1080×2340·440dpi에서 실행했습니다.

| 항목 | 결과 |
| --- | --- |
| Mock·Real Debug 및 AndroidTest APK | 빌드 성공 |
| Mock·Real Lint | 각각 오류 0개, 경고 14개 |
| `MockRepositoryTest` | 6개 통과: 중복·재시작 저장, 쓰기 실패 후 재시도, 조건 필터, 최근 기록 순위, 수정·삭제, Real 실패 |
| `PlayTimerTest` | 4개 통과: 일시정지 제외, 같은 부팅에서 복원, 재부팅 복원, 입력 유효성 |
| `LocalStorageTest` | 3개 통과: 실제 저장소 재생성·CRUD·중복 방지, 손상 데이터 보존, 세션·초안 복원 |
| `HomeTogetherTest` | 3개 통과: 탭·준비 안내, 로딩·실패·재시도·빈 결과·요약, 탭 복원·기존 입력 유지 |
| 320dp·글자 150% | UI 테스트 3개 추가 통과. 880×1760·440dpi, 스크롤로 주요 동작 접근 |
| 실제 Activity 실행 | Mock의 네 탭 및 Real의 설정 안내 확인 |
| 디자인 자산 | SVG 37개 SHA-256·크기 일치, 기존 폰트 일치 및 OFL 포함 |

큰 글자에서 안내 메시지가 다음 카드의 터치를 가리는 문제를 발견해, 스크롤 영역 아래에 메시지 공간을 확보했습니다. 동화 → 나들이 → 놀이 카드를 연속으로 누르고 각각 올바른 안내가 표시되는지 두 크기에서 확인했습니다.

Lint 경고는 버전·업데이트 안내 8개, Compose Modifier 인자 순서 1개, 백업 정책 1개, 런처 아이콘 1개, KTX 사용 권장 3개입니다. 의존성은 기존 검증 버전을 고정했으며 기능과 무관한 업데이트는 하지 않았습니다. 백업 정책·전용 런처 아이콘은 출시 준비에서 정리해야 합니다.

테스트는 별도 이름의 SharedPreferences만 사용하며 기존 사용자 기록은 지우지 않았습니다. 설치 전 APK와 디스플레이·글자 설정을 보관했다가 검증 후 복원했습니다. 에뮬레이터는 원래 실행 중이어서 그대로 유지했습니다.

실물 기기, API 26·37 런타임, 가로 화면·태블릿, 글자 200%, TalkBack, Release 빌드와 실제 서비스 연동은 검증하지 않았습니다. 후속 애니메이션의 프레임 성능도 이번 범위에 포함하지 않습니다.

## 화면 확인

기본 화면과 상태 캡처는 테스트용 데이터를 주입한 앱 영역 이미지입니다. HM-02 기기 화면과 Real 화면은 시스템 영역을 포함한 실제 Activity 캡처입니다. 테스트 직후 일부 카드의 회색은 눌림 효과이며 기본 배경은 흰색입니다.

| 홈 | 함께하기 (실제 기기 화면) |
| --- | --- |
| ![HM-01 기본 화면](screenshots/issue3/home.png) | ![HM-02 세 기능 균형](screenshots/issue3/together-device.png) |

| 홈 조회 실패·재시도 | 저장 기록이 있는 주간 요약 |
| --- | --- |
| ![조회 실패](screenshots/issue3/home-error.png) | ![기록 요약](screenshots/issue3/home-records.png) |

| 320dp·150% 홈 상단 | 스크롤 후 나들이와 안내 메시지 |
| --- | --- |
| ![큰 글자 홈](screenshots/issue3/home-large-font.png) | ![큰 글자 안내](screenshots/issue3/together-large-font-feedback.png) |

[큰 글자 함께하기 상단](screenshots/issue3/together-large-font.png) · [Real 설정 안내](screenshots/issue3/real.png)

## 검증 재현

실행 환경 설정과 일반 빌드·테스트는 [Android README](../README.md)를 따릅니다. 아래 명령은 SDK의 `adb`가 PATH에 있고 테스트 APK를 설치한 상태를 전제로 합니다. 여러 기기가 있으면 `adb -s 기기ID`를 사용합니다.

```sh
adb shell am instrument -w com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

작은 화면은 전용 에뮬레이터에서 먼저 현재 설정을 기록한 뒤 적용합니다. 이번 검증은 440dpi이며 다른 밀도에서는 실제 dp 너비가 달라집니다.

```sh
adb shell wm size
adb shell wm density
adb shell settings get system font_scale
adb shell wm size 880x1760
adb shell settings put system font_scale 1.5
adb shell am instrument -w -e class com.airang.app.HomeTogetherTest com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

검증 후 기록해 둔 크기 override와 글자 설정을 복원합니다. 원래 크기 override가 없고 `font_scale` 값이 `null`이었다면 다음과 같이 복원합니다.

```sh
adb shell wm size reset
adb shell settings delete system font_scale
```

`HomeTogetherTest`는 `files/issue3-screenshots/`에 상태별 이미지를 남깁니다. 일반 데이터 파일과 분리되어 있으며 스크린샷이 필요한 경우 `adb exec-out run-as com.airang.app.mock cat files/issue3-screenshots/HM-01.png > home.png`으로 가져올 수 있습니다.

## 다음 작업

1. 놀이 조건·추천·상세·타이머·반응 기록·완료(PL-01~06), 기록 목록·상세(RC-01~02)와 저장 흐름 연결.
2. 브랜드 오프닝·스크롤 등장·상호작용 애니메이션 이관 및 성능·사용성 검증.
