# AIRANG

**함께할수록, 더 가까이.**

AIRANG은 **2–6세 아이와 보호자가 함께하는 시간으로 유대를 쌓도록 돕는 앱**입니다. 무엇을 하고 놀지 고민하는 순간부터 가족의 목소리로 듣는 이야기, 주말 나들이, 함께한 기억까지 연결합니다.

[Figma 화면설계서](https://www.figma.com/design/sOYM1DuIy58kujlJdcTZdn?node-id=167-2272) · [Android 실행 안내](android/README.md) · [협업 규칙](docs/CONTRIBUTING.md)

## 어떤 경험을 만들고 있나요?

| 기능 | 아이디어 | 현재 상태 |
| --- | --- | --- |
| 함께 놀이 | 시간과 준비물에 맞는 놀이를 찾고 함께 진행해요. | 서버 추천·상세·타이머·반응 기록 |
| 가족 목소리 동화 | 익숙한 가족의 목소리로 듣고 직접 녹음해요. | 책장·캐스팅·녹음·재생·완료 기록 구현, AI는 Mock |
| 주말 나들이 | 아이와 갈 만한 장소와 부모들의 후기를 찾아요. | 장소 조회·찜·가족 방문 기록, 공개 정책에 따른 후기 게시 |
| 성장 기록 | 가족의 순간을 모아 보고 한 주를 돌아봐요. | 가족 기억 작성·수정·삭제, 주간 리포트 구현 |

Android에서 `realDebug`를 선택하면 배포 서버로 이메일 가입·로그인, 가족 초대, 아이·준비물 관리, 프로필·설정 저장, 놀이 추천·완료, 동화 읽기·가족 낭독·목소리 등록, 홈 요약·주간 리포트, 사진이 있는 기억 작성, 장소·방문 기록, 개인 찜과 계정 탈퇴를 이용할 수 있습니다. 공개 후기는 서버가 게시를 허용할 때 문안과 사진 공개에 동의한 후 게시합니다. `mockDebug`에서는 놀이·동화·목소리·나들이·기록을 포함한 전체 화면을 로컬 데이터로 체험합니다.

## 화면 미리보기

| 홈 | 놀이 추천 | 성장 기록 |
| :---: | :---: | :---: |
| <img src="android/docs/screenshots/issue9/home.png" width="200" alt="AIRANG 홈 화면" /> | <img src="android/docs/screenshots/issue7/PL-02.png" width="200" alt="조건에 맞는 놀이 추천" /> | <img src="android/docs/screenshots/issue7/RC-02.png" width="200" alt="놀이 결과와 가족의 기록" /> |

검증용 샘플 데이터 화면입니다. 하단 탭은 **홈 · 함께하기 · 기록 · 마이**이며, 함께하기의 놀이·동화·나들이 카드는 같은 비중으로 제공합니다.

## 기술 구성

| 영역 | 구성 | 적용 상태 |
| --- | --- | --- |
| Android | Kotlin · Jetpack Compose | 구현 중 |
| Backend | Node.js · NestJS | 인증·가족·놀이·동화·홈·기록·나들이·마이 Android 연동 |
| 인증·데이터 | NestJS Bearer 세션 · PostgreSQL | 배포 API 사용 |
| AI·음성 | 교체 가능한 공급자 인터페이스 | 실제 공급자 연동 예정 |

## 디렉토리 구조

```text
airang/
├── android/                  # Android 앱과 실행 설정
│   ├── app/src/main/
│   │   ├── java/com/airang/app/
│   │   │   ├── ui/           # Compose 화면·공통 UI·애니메이션
│   │   │   ├── domain/       # 인증·가족·놀이·동화·나들이·기록 모델
│   │   │   └── data/         # Repository·Mock·로컬 저장
│   │   ├── assets/figma/     # Figma 원본 SVG
│   │   ├── assets/story_audio/ # 오프라인 한국어 데모 음원
│   │   └── res/             # 폰트·테마·앱 리소스
│   ├── app/src/real/         # 배포 API와 연결된 Android 화면
│   ├── app/src/test/         # 단위 테스트
│   ├── app/src/androidTest/  # 기기·화면 테스트
│   └── docs/                # 화면 매핑·검증 결과·캡처
├── backend/                  # NestJS API 서버
│   ├── src/config/           # 환경 변수 검증
│   ├── src/health/           # 프로세스 생존 확인 API
│   ├── src/auth/             # 서버 인증
│   ├── src/family/           # 가족·초대
│   ├── src/children/         # 아이·준비물
│   └── test/                 # API 테스트
├── apk/                      # 바로 설치할 수 있는 실행 APK
├── ai/                       # AI 서비스 기본 구조·동화 대사 파서
├── docs/                     # 팀 공통 문서
└── .github/                  # 이슈·PR 템플릿
```

## APK로 바로 실행하기 (Run the APK)

빌드하지 않고 **[apk/AIRANG.apk](apk/AIRANG.apk)**를 설치해 실행할 수 있습니다. 배포 서버에 연결되는 `realDebug` 앱입니다.

1. Android 8.0(API 26) 이상 기기에서 APK를 내려받아 설치합니다. 안내가 나오면 출처를 알 수 없는 앱 설치를 허용합니다.
2. 인터넷에 연결한 뒤 앱을 열고 회원가입 또는 로그인합니다. 서버가 쉬고 있었다면 첫 응답이 1분 가까이 걸릴 수 있습니다.

> Download [apk/AIRANG.apk](apk/AIRANG.apk) and install it on an Android 8.0+ device (allow "Install unknown apps" if asked). An internet connection is required, and the first request may take up to a minute while the server wakes up.

## 빠르게 실행하기

1. Android Studio에서 **`android/`** 폴더를 엽니다.
2. **JDK 21 · Android SDK 37 · Build Tools 36.0.0**을 설정하고 Gradle Sync를 실행합니다.
3. Build Variants를 **`mockDebug`**로 선택하고 API 26 이상 기기에서 Run합니다.

첫 빌드에는 의존성 다운로드를 위한 인터넷이 필요합니다. Mock 실행에는 Firebase 설정·API 키·백엔드 서버가 필요하지 않습니다.

**놀이 흐름:** Mock 가입·로그인 → 가족·아이·준비물 설정 → 홈 → 놀이 조건 → 추천 → 상세 → 타이머 → 반응 기록 → 완료 → 기록 조회·수정·삭제

**동화 흐름:** 함께하기 → 책장 → 가족 캐스팅 → 동화 준비 → 듣기 → 완료 → 가족 기록. 마이의 내 목소리에서 녹음·확인·관리할 수 있습니다. Mock 가족 음성은 복제 음성이 아닌 기본 데모 음성입니다.

**Mock 나들이 흐름** 함께하기 → 기준역·조건 → 장소 추천 → 상세·찜 → 방문 기억 → 가족 기록. 공유는 별도 문장·사진을 고르는 미리보기이며, 부모 후기는 창작 예시입니다. 실제 게시·위치 조회 없이 동작합니다.

| 모드 | 앱 이름 | 동작 |
| --- | --- | --- |
| `mockDebug` | AIRANG · 로컬 | 개발용 데이터와 기기 내 저장 |
| `realDebug` | AIRANG | 배포 서버의 인증·가족·프로필, 놀이·동화·가족 목소리, 홈·주간 리포트·가족 기록, 장소·후기, 찜·탈퇴 |

## 더 알아보기

- [Android 개발 환경·빌드·테스트](android/README.md)
- [Backend 실행·Health API·Docker](backend/README.md)
- [AI 서비스·동화 대사 파서](ai/README.md)
- [인증·가족 화면과 Mock 체험·연동 계약](android/docs/auth-family.md)
- [동화·목소리 화면·녹음·재생·연동 계약](android/docs/story-voice.md)
- [나들이·가족 방문 기록·공유 미리보기](android/docs/outings.md)
- [홈·함께하기 화면과 디자인 기준](android/docs/home-together.md)
- [놀이·기록 화면과 저장 정책](android/docs/play-record.md)
- [애니메이션·접근성·성능 검증](android/docs/motion.md)
- [브랜치·커밋·PR 협업 규칙](docs/CONTRIBUTING.md)
