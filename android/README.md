# AIRANG Android

인증·초기 가족 설정(AU-01~04·OB-01~04), 가족 관리(FM-01·02), 마이(MY-01), 홈·함께하기(HM-01·02), 놀이(PL-01~06)·동화와 목소리(BK·DR·VC)·나들이(OT-01~04·SH-01~02·CM-01~02)·기록(RC-01·02)을 구현한 Android 앱입니다.
외부 서비스 설정 없이 `mockDebug`로 놀이 시작 → 기록 저장·조회·수정·삭제 흐름을 실행할 수 있습니다.
[QA(2026-11-23) 반영 결과](docs/qa-2026-11-23.md) · [나들이·후기 실행과 이슈 #67 검증](docs/outings.md) · [인증·가족 실행과 이슈 #62 검증](docs/auth-family.md) · [애니메이션·성능 검증](docs/motion.md) · [놀이·기록 화면 매핑과 이슈 #7 검증](docs/play-record.md) · [공통 기반·홈 이슈 #3 기록](docs/home-together.md)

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
| Compose UI·Foundation·Animation·Tooling | 1.10.4 |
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

배포 서버의 계정·가족 화면은 인터넷에 연결한 후 다음 명령으로 실행합니다. Android Studio에서는 Build Variants에서 `realDebug`를 선택합니다.

```sh
./gradlew :app:installRealDebug
adb shell am start -n com.airang.app/com.airang.app.MainActivity
```

Real API와 공개 후기 사진은 같은 빌드 설정을 사용합니다. 스테이징 빌드는 해당 서버 주소와 API 경로를 지정해 만듭니다.

```sh
./gradlew :app:assembleRealDebug -PairangApiBaseUrl=https://staging.example.org/api/v1
```

기본값은 기존 배포 서버입니다. 다른 HTTPS 주소를 지정하면 별도 앱 ID로 설치되므로 환경마다 계정 세션과 로컬 데이터를 따로 사용합니다. 스테이징의 Google 로그인에는 별도 HTTPS 호스트와 해당 빌드의 App Link 연결이 필요합니다. 아래 브라우저 로그인 계약을 참고하세요.

APK는 `app/build/outputs/apk/{mock,real}/debug/`, Lint 보고서는 `app/build/reports/`에 생성됩니다.
Windows에서는 `./gradlew` 대신 `gradlew.bat`를 사용합니다.

## 실행 모드와 현재 범위

| Variant | 앱 이름 | applicationId | 현재 동작 |
| --- | --- | --- | --- |
| `mockDebug` | AIRANG · 로컬 | `com.airang.app.mock` | Mock 인증·가족 설정·마이, 홈·함께하기, 놀이·기록 CRUD, 동화·목소리·직접 녹음, 나들이·공유 미리보기·예시 후기 |
| `realDebug` | AIRANG | `com.airang.app` | 이메일 가입·로그인, 가족·프로필, 놀이 추천·완료, 홈·주간 리포트·사진 기록, 동화·목소리, 장소·후기·찜·탈퇴 |

Real 모드는 [배포 Swagger](https://airang-backend-7m7p.onrender.com/api/docs)의 `/api/v1`을 HTTPS로 호출합니다. Firebase 설정 파일이나 서버 비밀 키를 APK에 넣지 않습니다. Google 로그인은 아래 브라우저 로그인 연동 절차를 따릅니다. 메일과 정식 약관 설정은 [서버 외부 설정 가이드](../backend/docs/identity-setup.md)를 참고하세요. 두 앱은 함께 설치할 수 있습니다.

- 신규 가입 전 서버가 게시한 문서와 버전을 확인하고 실제 동의를 보냅니다. 가입 여부와 문서 목록은 `GET /auth/options`를 따릅니다. 수업용 설정(`registrationEnabled: true`, `policies: []`)은 약관 없이 가입할 수 있습니다. 신규 가입이 제한된 환경에서도 기존 계정 로그인은 유지합니다. 비밀번호는 8~128자입니다. Google 로그인은 브라우저에서 인증한 뒤 앱으로 돌아와 AIRANG 세션을 발급받습니다. 재설정은 계정 유무와 관계없는 같은 안내를 표시하고 60초 후 다시 요청할 수 있습니다. 메일 링크에서 저장 후 앱으로 돌아와 로그인합니다.
- 가족 초대는 받은 43자 토큰으로 가족명·권한을 먼저 확인하고 별도 버튼으로 참여합니다. 여러 가족에 속해 있으면 관리할 가족을 선택할 수 있습니다. 관리자는 owner/member 권한을 지정해 초대하며 기존 구성원의 권한은 초대 수락으로 변경하지 않습니다. 관리 화면을 다시 열면 초대 목록과 선택한 초대의 상태를 확인합니다. 토큰은 발급 직후 화면에서만 공유할 수 있습니다. 공유 문구에는 AIRANG 초대라는 설명, 권한, 만료 시각, 넣는 곳을 함께 적고 토큰을 마지막 줄에 둡니다. 참여 화면은 그 문구를 통째로 붙여 넣어도 토큰만 골라 냅니다.
- 관리자는 구성원 역할·초대와 아이 프로필을 관리하고, 구성원은 아이 프로필을 조회하고 준비물을 관리할 수 있습니다. 내 프로필에서 닉네임·가족 안 호칭·선택 동네를 저장합니다. 호칭은 관리 권한과 별개이며 공개 후기에 자동 노출하지 않습니다. 기존 이메일 계정의 Google 연결은 현재 비밀번호와 같은 이메일의 Google 계정으로 재확인합니다. 앱 설정에서 알림·주간 리포트 수신 여부를 저장합니다. 화면이 한국어뿐이어서 언어 선택은 보여 주지 않고, 저장된 값은 그대로 유지합니다. 준비물·아이 프로필·구성원 역할을 저장하거나 삭제하면 들어온 화면으로 돌아갑니다.
- 세션은 Android Keystore 키로 암호화하여 기기에 보관합니다. 다시 실행하면 저장된 세션을 복원하고 만료 시 토큰을 회전합니다. 서버에서 로그아웃하면 기기의 세션도 삭제합니다. 만료되거나 폐기된 토큰의 401은 서버 코드가 `INVALID_TOKEN`이든 이전 배포의 `INVALID_CREDENTIALS`이든 토큰 회전을 거치고, 회전도 거절되면 로그인 화면으로 이동합니다. 비밀번호나 Google 재확인을 함께 보내는 요청(탈퇴, Google 연결)만 "이메일과 비밀번호를 확인해주세요."로 안내합니다. 로그아웃하면 전송 대기 중이던 목소리 녹음 파일도 기기에서 지웁니다. 화면이 조회만 하고 있을 때는 뒤로 가기와 하단 탭으로 그 조회를 멈추고 이동할 수 있고, 저장 중인 요청은 끝날 때까지 기다립니다. 당겨서 새로고침하는 화면은 불러오기에 실패했거나 비어 있을 때 **다시 시도**(또는 **상태 다시 확인**) 버튼도 함께 보여 줍니다.
- 가족에 아이를 등록한 뒤 **함께 놀이**에서 아이·시간·상태·공간·준비물을 선택합니다. 게시된 카탈로그에 조건을 만족하는 놀이가 있으면 상세 → 타이머 → 반응·메모 → 완료로 이어집니다. 추천 목록을 당기면 같은 추천을 다시 읽고, 다른 놀이는 목록 아래의 **다시 추천**으로 받습니다. 타이머의 이전·다음 단계 버튼은 늘 같은 자리에 있고, 갈 수 없는 쪽은 비활성으로 표시합니다. 서버의 공개 놀이 목록이 비어 있으면 조건을 바꿔도 추천 결과가 비어 있습니다.
- 타이머는 일시정지를 제외합니다. 가족 화면에서 함께 놀이를 다시 열면 같은 계정·가족의 진행 중인 놀이를 이어갑니다. 응답을 받지 못한 저장은 같은 내용과 요청 키로 재시도합니다.
- **활동 기록**에서 선택한 가족의 활동을 최신순으로 조회합니다. 상세에는 서버에 저장된 당시 아이·작성자 이름, 시각, 초 단위 시간, 반응·메모가 표시됩니다.
- **동화 책장**에서 게시된 책과 아이를 선택하면 문장별로 읽고, 마지막 문장에서 반응과 메모를 남겨 가족 활동 기록에 완독을 저장합니다. 문장 이동은 바로 반영하고 읽던 위치는 뒤에서 서버에 저장합니다. 연결이 끊겨도 받아 둔 문장은 넘길 수 있고, 위치는 기기에 남겨 두었다가 연결되면 저장합니다. 듣기·이전·다음 버튼은 화면 아래에 고정되어 문장이 바뀌어도 같은 자리에 있습니다. 책·아이를 다시 선택해 이어 읽을 수 있습니다.
- **가족 목소리**에서 본인의 목소리를 60초~2분 녹음하거나 기기의 WAV 파일을 선택합니다. 파일 선택은 16비트 모노 PCM, 60초~2분, 12MB 이하를 지원하며 업로드 전에 검사합니다. 녹음 전에 "내 목소리는 이렇게 쓰여요" 안내로 녹음이 AIRANG 서버에 보관되고 음성 합성 서비스 ElevenLabs(미국)로 전송된다는 것, 삭제·탈퇴 전까지 남는다는 것, 삭제 방법을 보여 줍니다. 미리 듣고 등록·가족 사용에 각각 동의한 뒤 전송합니다. 녹음하거나 듣는 동안에는 화면이 꺼지지 않습니다. 녹음하는 동안에는 화면 방향을 고정하고, 고정을 따르지 않는 큰 화면에서 화면이 다시 그려져도 녹음을 이어 갑니다. 앱이 화면에서 벗어나면 마이크를 끄고 그 녹음은 저장하지 않으며, 돌아왔을 때 이유를 안내합니다. 녹음 화면의 시작·마치기 버튼은 같은 자리에 있어서, 시작 직후 0.45초 동안의 두 번째 누름은 받지 않습니다. 녹음을 마치면 결과(길이·미리 듣기·동의)가 보이는 위치로 스크롤합니다. 책 상세의 **가족 캐스팅 시작**에서 역할별 목소리를 선택합니다. 등록이 끝난 목소리를 모두 배정하고 **이 목소리로 동화 준비**를 누르면 재생할 수 있는 첫 문장부터 들을 수 있습니다. 듣기 화면의 **보호자 읽기 설정**에서 속도·자동 넘김·문장 강조를 바꿀 수 있습니다. 모의 어댑터의 결과에는 모의 처리 안내가 표시됩니다.
- 직접 낭독은 음성 생성과 독립적으로 사용합니다. 읽기 화면에서 문장을 녹음·미리 듣고 가족 공유에 동의하면 비공개 WAV를 업로드합니다. 가족 구성원은 해당 문장에서 들을 수 있고 작성자는 공유 녹음을 삭제할 수 있습니다. Android에서 별도 공급자 키를 설정할 필요가 없습니다.
- **홈·기록**에서 오늘의 활동과 최근 기록, 한국 시간 기준 주간 리포트를 확인합니다. 기억 작성·수정(RC-03)과 주간 리포트(RC-04)는 두 모드가 공통 화면을 사용합니다. 실제 서버에서는 새 기억의 날짜를 지정하고 사진을 최대 5장 첨부할 수 있습니다. 날짜는 아이가 태어난 날부터 오늘까지만 고를 수 있습니다. 긴 변이 2048px를 넘는 사진은 올리기 전에 기기에서 2048px로 줄이고 방향을 바로 세웁니다. 기존 기록은 제목·날짜를 조회하고 시간·반응·메모·사진을 수정합니다. 서버 리포트의 시간은 한 주의 전체 활동 시간입니다. 작성자는 자신의 활동을 수정하거나 삭제할 수 있습니다.
- **함께하기 → 주말 나들이**에서 이동수단(대중교통·자동차·도보)과 시간(30분·1시간·90분)을 고른 뒤, 장소명이나 주소로 출발 위치를 검색해 목록에서 선택합니다. 일반 장소 목록과 아이별 추천에 같은 조건을 적용하고 카드에 예상 이동시간을 표시합니다. 한 페이지 안에서는 가까운 순서로 보여 줍니다. 장소 상세를 보고 돌아와도 불러온 목록과 페이지를 그대로 두고 다시 조회하지 않으며, 조건을 바꾸거나 나들이 화면을 벗어나면 비웁니다. **우리 가족 장소 추천**은 서버에 이 아이에게 추천할 장소가 있을 때만 보입니다. 좌표가 없어 이동시간을 계산할 수 없는 장소는 조건 화면과 결과 끝의 **이동시간 없이 전체 장소 보기**에서 볼 수 있습니다. 실제 모드에서 이용하려면 출발 위치 검색 및 해당 이동수단의 경로 API가 서버에 배포·설정되어 있어야 합니다. **부모들의 후기**는 서버 공개 정책을 따릅니다. 공개 공유가 꺼진 서버에서는 방문 기록을 저장한 뒤 공유 단계 없이 가족 기록으로 이동하고, 조건 화면의 후기 카드는 **우리 가족 나들이 기록**으로 바뀝니다. 켜져 있을 때에도 저장 뒤의 주 버튼은 **우리 가족만 간직할게요**이고 공유는 보조 버튼입니다. 원본 활동에서 내가 작성한 후기 문안과 선택한 사진을 복구합니다. 공개 공유가 꺼져 있어도 비공개 초안을 저장하고 이어 쓸 수 있습니다. 다른 기기의 수정과 충돌하면 최신 문안을 확인한 뒤 다시 저장합니다. 게시할 때에는 문안과 선택한 사진에 대해 별도 동의를 받습니다.
- **마이 → 찜 목록**에서 놀이·동화·장소를 볼 수 있습니다. 놀이와 동화는 개인 찜이고, 장소 상세의 하트는 현재 가족의 장소 목록에 추가하거나 해제합니다. **장소** 탭에서 이전 개인 찜이 있는 사람만 별도로 펼쳐 볼 수 있습니다. 해당 장소를 열고 하트를 누르면 가족과 공유됩니다. 이전 개인 찜은 그 목록에서 해제하고 되돌릴 수 있습니다. 공개 후기의 내 도움 반응과 총수도 상세에 다시 들어갈 때 서버에서 조회합니다. **마이 → 앱 설정**에서 알림·주간 리포트 수신을 서버에 저장합니다. AI 가족 음성 사용은 현재 기기의 로그인 계정별 설정으로, 끄면 새 동화 음성 생성과 재시도가 중지됩니다. 기존 음성 재생과 직접 녹음은 이용할 수 있습니다. 약관 메뉴에서 버전·시각별 실제 동의 기록을 조회합니다. 회원 탈퇴는 비밀번호 또는 Google 전용 계정의 새 Google 확인을 거칩니다. 앱을 다시 열어도 암호화된 접수증으로 삭제 상태를 확인할 수 있습니다.

**로컬 체험**

새 설치는 시작·로그인부터 진행합니다. 새 이메일로 로컬 체험 계정을 만들거나 `caregiver@example.com`과 임의의 8~128자 비밀번호로 지우네 가족을 체험할 수 있습니다. 비밀번호는 인증하거나 저장하지 않습니다. 기록은 처음에 비어 있습니다. `MockRepository`는 정적 놀이 목록과 SharedPreferences 기반 `LocalRecordStorage`를 사용합니다. 기존 앱과 같은 applicationId로 업데이트하면 저장된 기록과 조건·초안을 유지합니다.

홈 또는 함께하기의 놀이 버튼에서 조건 → 추천 → 상세 → 타이머 → 반응 기록 → 완료 → 기록 상세로 이동합니다. 기록 탭에서는 날짜별 목록·유형 필터·조회·수정·삭제를 사용할 수 있습니다. 저장·수정·삭제 후 홈 주간 요약과 기록 목록이 갱신됩니다.

함께하기의 세 카드는 동일한 비중을 유지합니다. 동화는 책장·찜·캐스팅·재생·완료 기록과 직접 읽기까지 연결했습니다. 마이·본인 가족 행에서 내 목소리를 녹음·관리합니다. 앱에 포함된 한국어 데모 음원은 외부 설정 없이 재생되며, Mock 가족 배정은 실제 음성 복제가 아닙니다. 녹음 시작에만 마이크 권한을 요청합니다. [동화·목소리 안내](docs/story-voice.md)를 확인하세요. 나들이는 이동수단·시간·출발 위치 선택과 추천·가족 찜·방문 기록·공유 미리보기·예시 후기로 연결했습니다. [나들이 안내](docs/outings.md)를 확인하세요. 기록 탭에서 기억 작성·수정(RC-03)과 주간 리포트(RC-04)를 이용합니다. 마이에서는 앱 설정·프로필·탈퇴 전 확인·가족 찜 목록(MY-02~05)을 엽니다. 탈퇴 요청은 실제 재인증 연동 전까지 로컬 안내로 제공하며, 생성 이야기는 실제 AI 대신 기록된 사실을 사용하는 ‘기본 이야기’입니다. 브랜드 오프닝·스크롤 등장·버튼 누름·선택 전환·완료 효과가 연결되어 있습니다. 오프닝은 건너뛸 수 있고, 시스템 애니메이션 제거 또는 TalkBack 터치 탐색 사용 시 추가 모션을 생략합니다.

타이머는 일시정지 시간을 제외합니다. 같은 부팅에서는 앱이 배경에 있는 시간도 실행 중이었다면 포함하며, 재부팅 시 마지막 체크포인트에서 일시정지 상태로 복구합니다. 화면을 떠날 때와 진행 중 주기적으로 체크포인트를 남깁니다. 반응은 필수, 시간은 1~1440분, 메모는 최대 200자이며 사진은 선택입니다. 작성 중 뒤로가기로 계속 작성·나중에 이어 쓰기·버리기를 선택할 수 있습니다.

Mock 화면 제목을 길게 누르면 개발용 상태 확인 창이 열립니다. 추천 실패·빈 결과·저장 실패·기록 조회 실패를 다음 해당 요청에 한 번 적용할 수 있습니다. 상태 변경은 실제 가족 데이터나 서버에 영향을 주지 않습니다.

화면은 시스템 영역을 피하고 최대 본문 너비 600dp, 세로 스크롤 및 글자 확대에 대응합니다. 큰 글자에서는 홈 헤더와 주요 카드가 세로로 배치되고, 안내 메시지는 카드 위에 겹치지 않도록 별도 공간을 사용합니다.

## Android Google 브라우저 로그인 연동

Real 앱은 Google 시스템 계정이 0개인 기기에서도 브라우저에서 인증하도록 구현했습니다. 아래 경로는 Android가 연동을 기다리는 서버 계약입니다. API 경로는 `/api/v1` 기준입니다.

| 요청 | Android와 서버가 주고받는 값 |
| --- | --- |
| `GET /auth/options` | `googleBrowserEnabled`로 버튼을 제어합니다. 이 필드가 없는 기존 배포는 `googleEnabled`를 사용합니다. 브라우저 시작 API가 아직 배포되지 않았으면 앱에서 준비 중이라는 안내와 이메일 로그인을 제공합니다. |
| `POST /auth/google/browser/start` | 앱이 `purpose`(`login`, `link`, `delete`), 무작위 `appState`, `codeChallenge`, `codeChallengeMethod: "S256"`을 전송합니다. 서버는 `{"authorizationUrl":"https://accounts.google.com/o/oauth2/v2/auth?..."}`를 반환합니다. `link`와 `delete`는 현재 AIRANG 세션으로 인증합니다. |
| `GET /auth/google/browser/callback` | Google에서 서버로 돌아오는 주소입니다. 서버는 Google OAuth의 state·nonce를 검증하고 원래 요청과 계정·목적에 묶인 일회용 코드를 발급합니다. 서버가 검증하는 OAuth state와 앱으로 되돌려 줄 `appState`의 역할을 구분합니다. |
| 앱 복귀 | 서버는 `https://<앱 연결 호스트>/auth/google/return?state=<원래 appState>&code=<일회용 코드>`로 돌려보냅니다. 실패는 `code` 대신 `error`를 사용합니다(취소는 `access_denied`). 두 파라미터만 허용합니다. 코드는 URL-safe 문자열이며 복귀 URL에는 토큰을 넣지 않습니다. |
| `POST /auth/google/browser/exchange` | 앱이 `{code, codeVerifier}`를 보내면 서버가 S256 검증과 코드 소비를 원자적으로 처리합니다. `login`은 기존 응답 `{accessToken, refreshToken, expiresIn, ...}`을 사용합니다. 가입 동의가 필요한 경우 `POLICY_CONSENT_REQUIRED`에서 코드를 보존해 같은 요청에 `consents`를 추가할 수 있어야 합니다. 기존 비밀번호 계정은 `GOOGLE_LINK_REQUIRED`로 안내합니다. |
| 연결·탈퇴 재인증 | 인증된 `exchange`는 현재 사용자·세션·목적에 묶인 단기 일회용 `reauthToken`을 반환합니다. 앱은 기존 `POST /users/me/google`에 `{password, googleReauthToken}`, 또는 `DELETE /users/me`에 `{confirm: true, googleReauthToken}`을 보냅니다. 서버가 같은 Google 사용자와 요청 목적을 검증해야 합니다. |

기본 앱 복귀 주소는 `https://airang-backend-7m7p.onrender.com/auth/google/return`입니다. 이 호스트의 `/.well-known/assetlinks.json`에 해당 Android 패키지와 실제 설치본의 서명 인증서 **SHA-256**을 연결합니다. 기본 Real 패키지는 `com.airang.app`이며, 스테이징은 별도 호스트와 해당 환경의 앱 ID를 사용합니다. Google Cloud의 Web 클라이언트에는 **서버 콜백**을 승인된 리디렉션 주소로 등록합니다.

브라우저를 닫으면 같은 화면에서 다시 시작할 수 있습니다. 답을 받지 못한 채 앱이 다시 보이면(브라우저를 닫았거나 홈 화면의 앱 아이콘으로 돌아온 경우) 로그인이 끝나지 않았다고 알리고, Google 화면을 다시 열거나 그만둘 수 있습니다. 다시 열 때에는 새 요청을 시작합니다. 서버는 요청 하나를 한 번만 받는데, 앱은 앞의 요청이 서버에서 이미 처리되었는지 알 수 없기 때문입니다. 이 안내는 앱 프로세스가 살아 있는 동안에만 보입니다. 앱은 복귀 확인값과 PKCE 검증값을 최대 10분 동안 기기에 암호화해 보관합니다. 로그인은 앱 프로세스를 새로 열어도 이어지며, 계정 연결·탈퇴는 원래 확인 화면을 떠났거나 앱 프로세스가 종료되었으면 다시 본인 확인을 요청합니다.

실제 연동 검증은 시스템 Google 계정이 0개인 기기에서 시작해 기존 회원 로그인, 신규 가입, 브라우저 취소, 만료 코드, 복귀 링크 중복 수신을 확인합니다. 로그인 후 앱을 다시 열어 AIRANG 세션이 유지되고 기기의 Google 계정 수가 그대로인지 확인합니다.

## 테스트

JVM 테스트는 위의 `testMockDebugUnitTest`로 실행합니다. 연결된 API 26 이상 기기에서 UI와 실제 로컬 저장을 확인하려면 다음을 실행합니다. 테스트는 임의 이름의 별도 SharedPreferences를 사용합니다.

```sh
./gradlew :app:assembleMockDebugAndroidTest
adb install -r app/build/outputs/apk/mock/debug/app-mock-debug.apk
adb install -r app/build/outputs/apk/androidTest/mock/debug/app-mock-debug-androidTest.apk
adb shell am instrument -w com.airang.app.mock.test/androidx.test.runner.AndroidJUnitRunner
```

`-r` 설치는 기존 앱 데이터를 유지합니다. 사용 중인 기기에서는 테스트 전 APK를 별도로 보관하거나 전용 테스트 에뮬레이터를 사용하세요. `connectedMockDebugAndroidTest`는 앱 설치·제거를 관리하므로 개인 기록이 있는 기기 대신 전용 기기에서 실행합니다.

전체 기기 테스트는 전용 기기에서 `:app:connectedRealDebugAndroidTest`와 `:app:connectedMockDebugAndroidTest`를 각각 실행합니다. `androidTest`에는 공통 화면 테스트, `androidTestReal`과 `androidTestMock`에는 해당 모드의 테스트가 있습니다.

Mock 동화 화면 테스트에서 PNG 캡처도 저장하려면 계측 실행에 `-e captureStoryScreens true`를 추가합니다.

Real 세션 회귀 테스트는 `:app:connectedRealDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=com.airang.app.hosted.HostedSessionTest`로 실행합니다. 배포 환경 쓰기 검증은 로그아웃된 전용 테스트 기기에서만 다음과 같이 실행합니다. 이 명령은 임시 계정·가족으로 서버 데이터를 생성하고, 테스트가 끝나면 계정 삭제 영수증의 완료 상태를 확인합니다.

```sh
./gradlew :app:connectedRealDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.package=com.airang.app.hosted \
  -Pandroid.testInstrumentationRunnerArguments.hostedWrites=true
```

놀이 연동 테스트는 `HostedPlayDeviceTest`입니다. 게시된 놀이가 없는 서버에서는 빈 추천 안내와 조건 복귀를 확인합니다. 샘플 놀이가 준비된 검증 환경에서 `requirePlay=true`를 함께 전달하면 추천 선택부터 활동 상세 재조회까지 모두 통과해야 합니다.

320dp·글자 150% 조건과 복원 방법은 [검증 문서](docs/play-record.md#검증-재현)에 정리했습니다.

## Git에 포함하는 파일

Gradle Wrapper 스크립트, 설정, `gradle-wrapper.jar`를 함께 커밋합니다. 루트 `.gitignore`의 `*.jar` 규칙은 `android/.gitignore`에서 Wrapper 경로에 한해 예외 처리했습니다. `gradlew`의 실행 권한도 유지합니다. `.gitattributes`로 Unix 스크립트는 LF, Windows 배치 파일은 CRLF를 사용합니다.
`local.properties`, `.gradle/`, `.kotlin/`, `.idea/`, `build/`, APK, 개인 환경 파일, Firebase 설정과 서명 키는 제외합니다.

## 작업 흐름

이슈 → `feature/이슈번호-기능명` → 작업·테스트 → `develop` 대상 PR → 리뷰 승인 → rebase merge → 브랜치 삭제 순서입니다.
커밋과 PR 제목은 팀의 `[build]`, `[feat]`, `[test]`, `[docs]` 등의 접두어 규칙을 사용합니다. `main`과 `develop`에 직접 push하지 않습니다.
이슈 #62 / `feature/62-auth-family`는 인증·가족 프론트엔드 구현입니다. [팀 협업 규칙](../docs/CONTRIBUTING.md)에 따라 PR에 `Closes #62`를 포함합니다.

## 검증 결과

이슈 #67의 최신 결과는 [나들이·후기 검증](docs/outings.md#검증)을 참고합니다. 이슈 #64의 결과는 [동화·목소리 검증](docs/story-voice.md#검증)을 참고합니다. 이슈 #62 결과는 [인증·가족 검증](docs/auth-family.md#검증)을 참고합니다. 아래는 이슈 #9 당시의 기록입니다.

2026-11-12, macOS / JDK 21 / Pixel 5 API 34 에뮬레이터 기준입니다.

- Mock·Real Debug 및 AndroidTest APK 빌드, JVM 테스트 11개 통과.
- 기본 환경 기기 테스트 31개, 320dp·글자 150% 테스트 17개, 가로·글자 150% 테스트 12개 통과.
- 실제 시스템 애니메이터 배율 0에서 오프닝 생략·홈·놀이·기록 테스트 8개 통과.
- Lint 각 모드 오류 0개·경고 16개. 자세한 항목은 [모션 검증 문서](docs/motion.md)에 기록했습니다.
- 실제 Activity 재실행 후 타이머·초안·저장 기록 복원과 사진 선택기 취소 시 입력 유지를 확인했습니다.
- 원본 SVG 45개가 기존 해시·크기와 일치합니다. 함께하기의 세 카드 비중과 #7의 저장·복원 정책을 유지합니다.
- 시작 성능은 동일 환경의 최적화 전후 APK와 녹화 유무를 구분해 측정했습니다. 모든 지표가 개선된 것은 아니며 수치와 환경의 한계를 [측정 결과](docs/motion.md#시작-성능-측정)에 함께 기록했습니다.
- 실물 기기·Release 성능, API 26·37 런타임, 실제 TalkBack 음성 탐색 전체 흐름, 글자 200% 및 실제 외부 서비스 연동은 미검증입니다.

실행 중이던 에뮬레이터의 기존 APK·데이터·화면·모션 설정을 보존하고, 임시 성능 측정 기기는 종료합니다.

### 공통 상태 확인

- 최근 들은 동화는 홈에서 다시 열 수 있습니다. 놀이 조건과 추천에는 현재 아이의 이름과 연령이 표시됩니다.
- 마이 → 앱 설정 → 로컬 연결 상태 → 연결 끊김 체험에서 기록과 직접 녹음을 저장해 보세요. 같은 화면에서 다시 연결한 뒤 항목별로 재시도할 수 있습니다. 대기 목록과 기록은 앱을 다시 열어도 유지됩니다. 이 체험에는 외부 서버나 인터넷이 필요하지 않습니다.
- 동화 준비 중 일부 문장이 실패하면 해당 문장만 다시 요청하거나 기본 음성으로 계속 들을 수 있습니다. 마이크 권한 거부 화면에서는 앱 설정이나 책장으로 이동합니다.
- 나들이 기억 작성 중 뒤로 가면 변경 내용을 계속 작성하거나 버릴 수 있습니다.

### 동화·목소리 연동 검증

전용 기기의 `HostedStoryContractTest`는 인증 갱신 시 동일 WAV·요청 키 재전송과 생성 결과의 재생 가능 판정을 검사합니다. `HostedStoryDeviceTest`는 `hostedWrites=true`에서 임시 계정·가족으로 책장을 열고 삭제 영수증을 확인합니다. 시드 동화와 Mock AI가 있는 격리 서버에 연결한 전용 빌드에서는 `localStoryFixture=true`를 함께 전달해 직접 녹음·비공개 재생·완독까지 검증합니다.

### 홈·기록·나들이·마이 연동 검증

전용 에뮬레이터에 실제 모드와 테스트 APK를 설치한 뒤 아래 명령을 실행합니다. 이 테스트는 새 임시 계정과 가족을 만들고, 조회·수정·탭 이동을 검증한 뒤 계정 삭제 접수증을 확인합니다.

```sh
adb shell am instrument -w -e hostedWrites true -e class 'com.airang.app.hosted.HostedFamilyServicesTest#privateServicesAndTabs' com.airang.app.test/androidx.test.runner.AndroidJUnitRunner
```

사진 후기 게시·반응·신고 검증은 테스트 APK가 localhost의 HTTPS 서버를 가리키고 서버의 공개 후기 정책을 켠 환경에서 `localCommunityFixture=true`로 실행합니다.
