export type OperationContract = readonly [
  summary: string,
  description: string,
  response?: string,
  errors?: Record<number, string>,
];
const conflict = {
  409: 'IDEMPOTENCY_CONFLICT 등: 같은 요청 키로 다른 내용을 보내거나 현재 상태와 충돌했습니다.',
};
const version = {
  409: 'VERSION_CONFLICT 등: 현재 버전·상태와 충돌했습니다. 최신 데이터를 조회한 후 다시 시도하세요.',
};
const ai = {
  503: 'AI_DISABLED 또는 외부 AI 요청 실패. AI_ADAPTER=disabled인 서버에서는 사용할 수 없습니다.',
};
const sharing = {
  503: 'PUBLIC_SHARING_DISABLED: 공개 공유 기능이 비활성화되어 있습니다. PUBLIC_SHARING_ENABLED=true인 서버에서만 사용할 수 있습니다.',
};
const upload =
  'multipart/form-data로 file, purpose, idempotencyKey를 보냅니다. 이미지: JPEG/PNG/WebP, 최대 10 MiB·2천만 픽셀, EXIF 제거 후 WebP 변환. 음성: mono PCM 16-bit WAV, 16/22.05/24/44.1/48 kHz, 최대 12 MiB. purpose=voice(목소리 학습 샘플)는 60~120초, purpose=recording(직접 녹음)은 1~120초입니다. 업로드 후 반환된 id를 사진·음성 API에 사용하세요.';
const activity =
  'play/story는 종류에 맞는 contentId가 필수이며 title은 보내지 않습니다. outing은 장소 contentId 또는 직접 입력한 title 중 하나를 사용합니다. memory는 title이 필수입니다. neighborhood는 outing에서만 허용됩니다. durationSeconds는 초 단위입니다. photoMediaIds는 같은 가족의 준비된 이미지 최대 5개입니다.';
const routeFilter =
  '주소·장소 출발은 /transit/origins 결과의 originLatitude·originLongitude, travelMode(transit/car/walk), maxTravelMinutes(30/60/90)를 함께 보냅니다. 기존 역 출발은 originStationId와 maxTravelMinutes만 보내 대중교통으로 조회할 수 있습니다. 역 ID와 출발 좌표를 함께 보내면 400입니다. 이동시간 상한은 경로의 총 소요시간을 초 단위로 비교하고 표시값 estimatedTravelMinutes는 분 단위로 올립니다. 30분에 1800초는 포함하고 1801초는 제외합니다. 출발지와 같은 지점의 장소는 0분입니다. 대중교통에서 버스·지하철 경로가 없는 장소는 도보 경로의 시간으로 판정하므로 걸어서 갈 수 있는 가까운 장소도 포함됩니다(도보 경로를 조회하지 못한 장소는 목록을 실패시키지 않고 제외). 좌표 미확인·경로 없음은 제외하며 공급자 오류는 503입니다. 경로 결과는 현재 검색에서만 사용합니다.';
const travelLimit = {
  429: 'RATE_LIMITED: 이동 조건이 있는 장소 목록·가족 추천 조회는 로그인한 사용자별로 합쳐 분당 20회(서버 설정 TRANSIT_USER_SEARCHES_PER_MINUTE)로 제한됩니다. Retry-After 헤더의 초가 지난 뒤 다시 조회하세요. 이동 조건이 없는 조회는 세지 않습니다.',
};
export const operationContracts: Record<string, OperationContract> = {
  GoogleBrowserController_start: [
    '브라우저 Google 인증 시작',
    '앱이 PKCE verifier를 생성해 S256 codeChallenge와 43자 무작위 appState를 보냅니다. 반환된 authorizationUrl을 외부 브라우저로 여세요. 서버 OAuth state/nonce는 별도로 생성합니다. purpose=login(기본)은 비로그인, link/delete는 기존 Bearer 세션이 필수입니다. redirect URI·앱 복귀 URL을 요청으로 지정할 수 없습니다. 인증 시도는 10분 유효합니다.',
    'GoogleBrowserStart',
    {
      401: 'AUTH_REQUIRED 또는 INVALID_TOKEN',
      503: 'GOOGLE_NOT_CONFIGURED: Web client secret·서버 콜백·앱 복귀·실제 Android 서명 지문 설정 필요',
      429: '분당 10회 제한',
    },
  ],
  GoogleBrowserController_callback: [
    'Google 브라우저 인증 결과 수신 (Google 전용)',
    'Google이 state와 code 또는 error를 전달합니다. 서버가 state를 한 번만 소비하고 Google 코드 교환·ID token audience/issuer/만료/nonce 검증 후 고정 HTTPS /auth/google/return?state=<appState>&code=<AIRANG 코드>로 302 이동합니다. 실패는 code 대신 error를 전달합니다. AIRANG 코드는 최대 2분 유효하며 Google 토큰·AIRANG 세션·개인정보는 URL에 전달하지 않습니다. 알 수 없거나 만료·이미 사용한 state는 앱으로 이동하지 않고, 사용자의 브라우저가 읽을 수 있는 401 안내 페이지(HTML, 앱 복귀 링크 포함)를 보냅니다. Android가 직접 호출하는 API가 아닙니다.',
    'redirect',
    {
      401: '알 수 없거나 만료·이미 사용한 OAuth state. JSON이 아닌 HTML 안내 페이지',
      503: 'GOOGLE_NOT_CONFIGURED',
      429: '인증 결과 수신 횟수 제한',
    },
  ],
  GoogleBrowserController_exchange: [
    '앱의 일회용 코드 교환·로그인 완료',
    '앱 복귀 URL의 AIRANG code와 원래 codeVerifier를 JSON으로 보냅니다. PKCE 일치·만료·용도·세션을 검사하고 성공한 교환은 한 번만 소비합니다. login은 기존 TokenResponse를 반환합니다. 신규 사용자의 POLICY_CONSENT_REQUIRED는 코드 유효기간 내 consents를 보완해 재시도할 수 있습니다. link/delete는 시작한 동일 Bearer 세션으로 호출하고 reauthToken을 받습니다. 연결은 기존 POST /users/me/google에 password와 googleReauthToken, 탈퇴는 DELETE /users/me에 confirm=true와 googleReauthToken을 보냅니다. 재인증 토큰도 최대2분·단회·용도 및 세션 고정입니다.',
    'GoogleBrowserExchange',
    {
      400: 'POLICY_CONSENT_REQUIRED 또는 GOOGLE_EMAIL_MISMATCH 또는 INVALID_REQUEST',
      401: 'GOOGLE_PKCE_INVALID, GOOGLE_BROWSER_CODE_EXPIRED, GOOGLE_BROWSER_CODE_USED, GOOGLE_CHALLENGE_INVALID, INVALID_TOKEN',
      409: 'GOOGLE_LINK_REQUIRED 또는 GOOGLE_ACCOUNT_CONFLICT',
      503: 'GOOGLE_NOT_CONFIGURED 또는 POLICY_NOT_CONFIGURED',
      429: '분당 10회 제한',
    },
  ],
  TransitController_origins: [
    '출발 주소·장소 검색',
    '도로명·지번 주소 또는 장소명을 2~80자로 입력하세요. 카카오 로컬 검색 결과에서 이름과 주소를 함께 표시하고, 사용자가 고른 항목의 latitude·longitude를 장소 목록과 가족 추천에 보냅니다. 응답은 private, no-store이며 일치 결과가 없으면 items가 비어 있습니다.',
    'TravelOriginSearch',
    {
      429: '출발 위치 검색은 분당 30회로 제한됩니다.',
      503: 'TRANSIT_NOT_CONFIGURED, TRANSIT_UNAVAILABLE 또는 TRANSIT_QUOTA_EXCEEDED. 검색 제공자의 설정·연결·조회 한도를 확인하세요. 카카오가 키·API 권한·허용 IP를 거부(HTTP 401·403)하면 TRANSIT_NOT_CONFIGURED입니다. 검색 호출 예산은 경로 조회 예산과 따로 세므로 경로 한도가 소진돼도 검색은 계속됩니다.',
    },
  ],
  TransitController_search: [
    '출발 기준역 검색',
    'query에 2~80자 역 이름, limit(기본20·최대50)을 보냅니다. 서버에 포함한 국가철도공단 전국 도시철도 역 목록의 ID·역명·노선·위경도를 반환합니다. 외부 API 키·고정 IP가 필요 없으며 실시간 개통·폐역 정보를 보장하지 않습니다. 같은 이름·환승 노선은 ID와 line으로 선택하고 id를 originStationId로 사용하세요. 구·동 별칭이나 앱이 만든 좌표를 보내지 않습니다.',
    'TransitStationSearch',
    {
      429: '역 검색은 분당 30회로 제한됩니다.',
    },
  ],
  TransitController_station: [
    '선택한 기준역 상세 조회',
    '역 검색의 krrail: 접두사와 24자리 소문자 16진수 ID를 전달합니다. 검색 이력이 없어도 서버의 공식 역 목록에서 좌표를 복구합니다. 외부 API 키·고정 IP가 필요 없습니다. 이전 odsay: ID는 사용할 수 없으므로 역을 다시 선택합니다. 클라이언트 좌표를 신뢰하거나 동네 이름으로 출발점을 추정하지 않습니다.',
    'TransitStation',
    {
      400: 'INVALID_STATION_ID: 역 ID 형식 오류',
      404: 'STATION_NOT_FOUND: 역 없음',
      429: '역 조회 요청 횟수 초과',
    },
  ],
  IdentityController_options: [
    '로그인·가입 기능과 약관 조회',
    '로그인 전 기능 활성 상태와 현재 약관 문서 id·URL·버전을 조회합니다. googleEnabled는 기존 ID token 로그인, googleBrowserEnabled는 Web client secret·콜백·HTTPS 앱 복귀·서명 지문까지 설정된 브라우저 로그인 여부입니다. Android 브라우저 버튼은 googleBrowserEnabled를 사용합니다. 수업용 기본 설정에서는 문서 없이도 신규 가입이 가능합니다. AUTH_REQUIRE_POLICY_DOCUMENTS=true인 공개 모드에서 문서가 비면 신규 이메일·Google 가입만 비활성화하며 기존 로그인은 유지합니다. Google web client ID는 공개 식별자이며 비밀 키가 아닙니다.',
    'AuthOptions',
    { 429: '분당 60회로 제한됩니다.' },
  ],
  IdentityController_challenge: [
    'Google 로그인용 일회용 nonce 발급',
    'Google 기능 활성화 후 호출합니다. id는 challengeId로 보관하고 nonce는 Android Credential Manager의 setNonce에 전달합니다. 5분간 유효하며 성공한 로그인·연결·탈퇴 재인증에서 한 번만 사용할 수 있습니다.',
    'GoogleChallenge',
    { 503: 'GOOGLE_NOT_CONFIGURED', 429: '인증 요청 횟수 초과' },
  ],
  IdentityController_google: [
    'Google 계정으로 로그인·가입',
    '공식 Google ID token과 발급받은 challengeId를 보냅니다. 서명·issuer·audience·만료·이메일 검증·nonce를 확인하고 AIRANG opaque 토큰을 발급합니다. 신규 계정은 현재 약관별 동의가 필요합니다. 같은 이메일의 기존 계정은 자동 연결하지 않습니다.',
    'TokenResponse',
    {
      401: 'GOOGLE_TOKEN_INVALID 또는 GOOGLE_CHALLENGE_INVALID',
      409: 'GOOGLE_LINK_REQUIRED 또는 GOOGLE_ACCOUNT_CONFLICT',
      503: 'GOOGLE_NOT_CONFIGURED 또는 POLICY_NOT_CONFIGURED',
      429: '인증 요청 횟수 초과',
    },
  ],
  IdentityController_link: [
    '기존 계정에 Google 연결',
    '먼저 기존 계정으로 로그인합니다. 현재 비밀번호와 새 Google challengeId·idToken 또는 브라우저 link 목적에서 받은 googleReauthToken으로 재확인합니다. 새 증명과 기존 ID token 방식을 혼합하지 않습니다. 브라우저 증명은 시작한 동일 세션에 묶여 있으며 Google 이메일과 현재 계정 이메일이 일치해야 합니다. 다른 계정에 연결된 Google ID는 사용할 수 없습니다.',
    'GoogleLinked',
    {
      401: 'INVALID_CREDENTIALS(현재 비밀번호 불일치) 또는 GOOGLE_TOKEN_INVALID. 세션 토큰이 유효하지 않으면 INVALID_TOKEN',
      409: 'GOOGLE_ACCOUNT_CONFLICT',
      503: 'GOOGLE_NOT_CONFIGURED',
      429: '인증 요청 횟수 초과',
    },
  ],
  IdentityController_methods: [
    '내 로그인 수단 조회',
    '비밀번호 로그인 가능 여부와 Google 연결 여부를 확인합니다. Google 신규 계정은 비밀번호가 없으므로 탈퇴 시 새 Google 토큰으로 재인증하거나 비밀번호 재설정 후 비밀번호를 사용할 수 있습니다.',
    'AuthMethods',
  ],
  IdentityController_consents: [
    '내 약관 동의 이력',
    '내가 제출한 약관별 id·버전·동의 여부·서버 기록 시각·문서 URL을 조회합니다. 과거 계정의 동의를 추정하여 생성하지 않습니다.',
    'PolicyHistory',
  ],
  IdentityController_consent: [
    '현재 약관 동의 기록',
    'auth/options에서 받은 현재 문서별 버전과 동의 여부를 보냅니다. 필수 문서는 true, 선택 문서는 실제 선택을 기록하며 이전 이력을 덮어쓰지 않습니다. 같은 문서·버전에 대해 가장 최근 기록과 같은 선택을 다시 보내면 이력에 줄을 추가하지 않으므로, 응답을 받지 못해 다시 보내도 안전합니다.',
    'PolicyHistory',
    { 503: 'POLICY_NOT_CONFIGURED', 429: '인증 요청 횟수 초과' },
  ],
  IdentityController_reset: [
    '비밀번호 재설정 메일 요청',
    '이메일을 보내면 계정 유무·메일 실패·주소별 60초 재요청 제한과 무관하게 같은 202 안내를 반환합니다. 실제 메일은 응답과 분리해 처리하며 링크의 토큰은 15분간 한 번만 유효합니다. 토큰을 API 응답·로그에 반환하지 않습니다.',
    'ResetAccepted',
    { 503: 'PASSWORD_RESET_NOT_CONFIGURED', 429: '인증 요청 횟수 초과' },
  ],
  IdentityController_confirm: [
    '새 비밀번호 저장',
    '메일의 일회용 token과 8~128자 새 password를 보냅니다. 성공 시 기존 access/refresh 세션을 모두 폐기합니다. 이미 사용·만료된 토큰은 400이며 Google 계정도 비밀번호를 설정할 수 있습니다.',
    undefined,
    { 503: 'PASSWORD_RESET_NOT_CONFIGURED', 429: '인증 요청 횟수 초과' },
  ],
  OutingsController_areas: [
    '선택 가능한 장소 지역',
    '현재 게시된 장소의 주소에서 확인된 구/군과 저장된 동 이름·건수를 반환합니다. 좌표·연령·시간 미확인 장소도 포함하며 이름이 확인되지 않은 지역은 추정하지 않고 건수로 구분합니다. 목록의 이름을 /places의 district/neighborhood에 정확히 전달하세요.',
    'PlaceAreas',
  ],
  OutingsController_favoritePlaces: [
    '가족이 함께 찜한 장소',
    '현재 가족 구성원이 공유하는 장소 목록입니다. 개인 찜과 별도로 저장되며 미게시 장소는 제외됩니다. UUID cursor를 사용합니다.',
    'PlacePage',
  ],
  OutingsController_favoriteStatus: [
    '가족 장소 찜 단건 조회',
    '가족 구성원이 공개된 장소의 가족 공유 찜 여부를 조회합니다. 목록을 순회하지 않아도 됩니다. 개인 찜과는 별도 상태입니다. 비공개·삭제 장소 또는 다른 가족은 404입니다.',
    'FavoriteStatus',
  ],
  OutingsController_savePlace: [
    '가족 장소 찜 추가',
    '같은 가족 구성원이 함께 볼 수 있는 장소 찜을 추가합니다. 공개된 place만 허용하며 중복 요청도 204입니다. 개인 찜은 변경하지 않습니다.',
  ],
  OutingsController_unsavePlace: [
    '가족 장소 찜 해제',
    '가족 구성원 누구나 공유 찜을 해제할 수 있습니다. 이미 해제되어도 204입니다. 가족에서 제외된 사용자는 접근할 수 없습니다.',
  ],
  InviteController_preview: [
    '초대받은 가족 미리보기',
    '로그인 후 토큰을 body에 전달합니다. 가족명·부여될 권한·만료 시각만 확인하며 토큰을 소모하거나 가입하지 않습니다. 참여 버튼에서 accept를 호출하면 만료·취소·사용 여부를 다시 검증합니다. 기존 구성원의 권한은 초대 수락으로 바뀌지 않습니다.',
    'InvitePreview',
    {
      404: 'FAMILY_NOT_FOUND: 알 수 없거나 만료·취소·사용된 초대, 또는 발급한 사람이 더 이상 owner가 아닌 초대',
      429: '미리보기는 분당 10회로 제한됩니다.',
    },
  ],
  ProfileController_extended: [
    '내 보호자 프로필 조회',
    '이름·가족 안 호칭·선택 동네를 조회합니다. 미설정 호칭·동네는 빈 문자열이며 가족 권한과 별개입니다.',
    'ExtendedProfile',
  ],
  ProfileController_updateExtended: [
    '내 보호자 프로필 저장',
    '변경할 필드를 최소 하나 보냅니다. addressAs·neighborhood는 빈 문자열로 해제하며 null은 허용하지 않습니다. 다른 가족 구성원이나 공개 후기에 자동 노출하지 않습니다.',
    'ExtendedProfile',
  ],
  AuthController_register: [
    '회원가입',
    '이메일·비밀번호·표시 이름으로 가입하고 바로 로그인 토큰을 받습니다. 이메일은 공백 제거 후 소문자로 저장됩니다.',
    'TokenResponse',
    {
      409: 'EMAIL_EXISTS: 이미 가입된 이메일입니다.',
      503: 'POLICY_NOT_CONFIGURED: AUTH_REQUIRE_POLICY_DOCUMENTS=true인데 필수 문서가 없어 신규 가입이 비활성화됨',
      429: '인증 요청 횟수 초과',
    },
  ],
  AuthController_login: [
    '로그인',
    '성공 시 accessToken과 refreshToken을 받습니다. accessToken을 우측 Authorize에 입력하면 잠금 표시 API를 실행할 수 있습니다.',
    'TokenResponse',
    {
      401: 'INVALID_CREDENTIALS: 이메일 또는 비밀번호가 올바르지 않습니다.',
      429: '인증 요청 횟수 초과',
    },
  ],
  AuthController_refresh: [
    '로그인 토큰 갱신',
    '현재 refreshToken을 보내 새 토큰 쌍을 받습니다. 갱신 시 기존 토큰 쌍은 폐기되므로 새 토큰 둘 다 저장하세요. 응답을 받지 못했다면 같은 refreshToken을 30초 안에 다시 보내 새 쌍을 받을 수 있습니다(직전 갱신에 쓴 토큰에 한함). 그 밖에 이미 사용한 토큰을 다시 보내면 재사용으로 보고 세션 전체를 폐기합니다.',
    'TokenResponse',
    {
      401: 'INVALID_TOKEN: 유효하지 않거나 만료·폐기·재사용된 refreshToken. 다시 로그인해야 합니다.',
      429: '인증 요청 횟수 초과',
    },
  ],
  AuthController_logout: [
    '로그아웃',
    '현재 세션의 accessToken과 refreshToken을 폐기합니다. 성공 응답 본문은 없습니다.',
    undefined,
    { 429: '인증 요청 횟수 초과' },
  ],
  UsersController_me: [
    '내 프로필 조회',
    '현재 Bearer 토큰으로 로그인한 사용자 정보를 조회합니다.',
    'UserResponse',
  ],
  ProfileController_profile: [
    '표시 이름 변경',
    '내 프로필의 displayName을 변경하고 변경된 사용자 정보를 반환합니다.',
    'UserResponse',
  ],
  ProfileController_settings: [
    '내 설정 조회',
    '알림·주간 리포트 수신 및 언어 선호값을 조회합니다. 현재 범위는 선호값 저장·조회이며 푸시 전달·주간 발송·앱 UI 언어 변경 완료를 뜻하지 않습니다. 저장된 설정이 없으면 기본값을 반환합니다.',
    'UserSettings',
  ],
  ProfileController_updateSettings: [
    '내 설정 변경',
    '변경할 선호 필드만 보냅니다. 최소 하나의 필드가 필요하며 null은 허용하지 않습니다. 성공은 선호 저장 완료이며 알림 발송·주간 리포트 전송·화면 번역을 약속하지 않습니다.',
    'UserSettings',
  ],
  ProfileController_favorites: [
    '즐겨찾기 목록',
    '공개 상태인 즐겨찾기 콘텐츠를 UUID 오름차순으로 조회합니다. kind는 play/story/place입니다.',
    'CatalogPage',
  ],
  ProfileController_favoriteStatus: [
    '개인 찜 단건 조회',
    '공개된 콘텐츠의 로그인 사용자 개인 찜 여부를 조회합니다. false도 정상 200입니다. 미공개·삭제 콘텐츠는 404이며 가족 공유 장소 찜은 별도 경로로 조회하세요.',
    'FavoriteStatus',
  ],
  ProfileController_add: [
    '즐겨찾기 추가',
    '콘텐츠 UUID를 경로에 넣습니다. 이미 등록된 경우에도 성공하며 응답 본문은 없습니다. 요청 body는 필요하지 않습니다.',
  ],
  ProfileController_remove: [
    '즐겨찾기 해제',
    '이미 해제된 경우에도 성공하며 응답 본문은 없습니다.',
  ],
  FamilyController_create: [
    '가족 생성',
    '새 가족을 만들고 생성자를 owner로 등록합니다. 같은 idempotencyKey와 같은 이름을 재전송하면 기존 가족을 반환합니다.',
    'Family',
    conflict,
  ],
  FamilyController_list: [
    '내 가족 목록',
    '내가 속한 가족과 각 가족에서의 내 권한을 반환합니다. 가족이 없으면 []입니다.',
    'FamilyMembership[]',
  ],
  FamilyController_get: [
    '가족 상세 조회',
    '해당 가족 구성원만 가족 이름과 구성원·권한을 조회할 수 있습니다.',
    'FamilyDetail',
  ],
  FamilyController_invite: [
    '가족 초대 생성',
    'owner만 초대할 수 있습니다. 반환된 token을 초대받을 사용자에게 전달하세요. 같은 키로 token을 재조회할 수 없으므로 생성 응답을 보관하세요.',
    'FamilyInvite',
    {
      403: 'OWNER_REQUIRED: owner 권한 필요',
      409: 'INVITE_ALREADY_CREATED: 이 키로 이미 생성된 초대',
    },
  ],
  FamilyController_revoke: [
    '가족 초대 취소',
    'owner만 해당 가족의 초대를 취소할 수 있습니다. 성공 응답 본문은 없습니다.',
    undefined,
    { 403: 'OWNER_REQUIRED' },
  ],
  FamilyController_invites: [
    '발급한 가족 초대 상태 목록',
    'owner 전용. 최신순으로 active/used/expired/revoked 상태를 조회합니다. 토큰 원문은 다시 반환하지 않습니다. active 초대 재발급은 기존 초대를 DELETE로 취소한 뒤 새 idempotencyKey로 POST하세요.',
    'InviteStatusPage',
    { 403: 'OWNER_REQUIRED' },
  ],
  FamilyController_inviteStatus: [
    '가족 초대 단건 상태',
    'owner 전용. 다른 기기에서 수락하거나 서버 시각으로 만료된 상태도 즉시 반영합니다. 토큰·해시·수락자 식별자를 노출하지 않습니다. used 상태는 취소 이력보다 우선합니다.',
    'InviteStatus',
    { 403: 'OWNER_REQUIRED' },
  ],
  FamilyController_role: [
    '가족 구성원 권한 변경',
    'owner가 다른 구성원을 owner/member로 변경합니다. 마지막 owner의 권한을 내릴 수 없습니다. member로 내리면 그 사람이 발급한 미사용 초대가 취소됩니다.',
    undefined,
    { 403: 'OWNER_REQUIRED', ...version },
  ],
  FamilyController_remove: [
    '가족 구성원 제거·가족 나가기',
    'owner가 구성원을 제거합니다. userId가 본인이면 owner가 아니어도 스스로 가족을 나갈 수 있습니다. 마지막 owner는 제거하거나 나갈 수 없습니다(409 LAST_OWNER). 제거되거나 나간 사람의 음성 사용 권한이 철회되고, 발급해 둔 미사용 초대가 취소되며, 문장 녹음과 목소리 등록 녹음은 가족에서 내려가 파일이 삭제됩니다. 활동 기록과 사진은 가족에 남습니다.',
    undefined,
    {
      403: 'OWNER_REQUIRED: 다른 구성원을 제거하려면 owner 권한 필요',
      ...version,
    },
  ],
  InviteController_accept: [
    '가족 초대 수락',
    '로그인 후 받은 초대 token을 보냅니다. 만료·취소·다른 사용자에게 사용된 초대는 수락할 수 없습니다. 발급한 사람이 더 이상 그 가족의 owner가 아닌 초대도 404입니다.',
    'AcceptedInvite',
    {
      404: 'FAMILY_NOT_FOUND: 알 수 없거나 취소된 초대, 또는 발급한 사람이 더 이상 owner가 아닌 초대',
      409: 'INVITE_USED(다른 사용자가 사용), INVITE_EXPIRED 또는 FAMILY_MEMBER_LIMIT(가족 20명)',
    },
  ],
  ChildrenController_children: [
    '아이 목록',
    '해당 가족의 삭제되지 않은 아이 목록입니다.',
    'Child[]',
  ],
  ChildrenController_child: [
    '아이 상세 조회',
    '가족 구성원이 아이 프로필을 조회합니다.',
    'Child',
  ],
  ChildrenController_create: [
    '아이 등록',
    'owner만 등록할 수 있습니다. birthDate는 1900-01-01부터 한국 시간 오늘까지의 실제 날짜입니다.',
    'Child',
    { 403: 'OWNER_REQUIRED', ...conflict },
  ],
  ChildrenController_update: [
    '아이 정보 변경',
    'owner가 별명·생년월일 중 변경할 필드만 보냅니다. null은 허용하지 않습니다.',
    'Child',
    { 403: 'OWNER_REQUIRED' },
  ],
  ChildrenController_remove: [
    '아이 삭제',
    'owner가 아이를 삭제합니다. 이후 목록과 새 활동 대상에서 제외됩니다.',
    undefined,
    { 403: 'OWNER_REQUIRED' },
  ],
  ChildrenController_supplies: [
    '가족 준비물 목록',
    '가족 구성원이 등록된 준비물과 사용 가능 여부를 조회합니다.',
    'Supply[]',
  ],
  ChildrenController_supplyCreate: [
    '준비물 등록',
    '가족 구성원이 준비물을 등록합니다. 사용 가능한 준비물은 놀이 추천에 반영됩니다.',
    'Supply',
    conflict,
  ],
  ChildrenController_supplyUpdate: [
    '준비물 변경',
    '이름 또는 available 중 변경할 필드만 보냅니다. null은 허용하지 않습니다.',
    'Supply',
    { 409: 'SUPPLY_EXISTS: 같은 이름의 준비물이 이미 있음' },
  ],
  ChildrenController_supplyRemove: [
    '준비물 삭제',
    '가족 구성원이 준비물을 삭제합니다. 성공 응답 본문은 없습니다.',
  ],
  ContentController_list: [
    '공개 콘텐츠 목록',
    '로그인 없이 조회합니다. kind 경로는 plays/stories/places입니다. UUID 오름차순 페이지이며 ageMonths/maxDurationMinutes 필터는 미확인·추천 보류 장소를 제외합니다.',
    'CatalogPage',
  ],
  ContentController_get: [
    '공개 콘텐츠 상세',
    '로그인 없이 공개된 콘텐츠를 조회합니다. kind 경로는 plays/stories/places입니다. 동화 연동에는 정규화된 /stories/{id} 사용을 권장합니다.',
    'CatalogItem',
  ],
  MediaController_upload: [
    '가족 파일 업로드',
    upload,
    'Media',
    {
      400: 'INVALID_MEDIA: 지원하지 않는 파일·형식·길이. SAMPLE_TOO_SHORT: purpose=voice WAV가 60초 미만입니다.',
      ...conflict,
      413: '파일 또는 multipart 크기 제한 초과',
      429: '업로드 요청은 분당 10회로 제한됩니다.',
      503: 'MEDIA_UNAVAILABLE: 같은 키의 재전송에서 저장된 파일을 확인하지 못함. 잠시 뒤 같은 키로 다시 보내세요.',
    },
  ],
  MediaController_metadata: [
    '파일 정보 조회',
    '가족 구성원이 파일 목적·타입·크기를 조회합니다. 실제 파일 바이트는 /media/{id}/content를 사용하세요.',
    'Media',
  ],
  MediaController_content: [
    '비공개 파일 다운로드',
    'Bearer 인증이 필요한 바이너리 응답입니다. image 목적은 image/webp, voice/recording은 audio/wav입니다. JSON으로 파싱하지 말고 Blob/바이트로 처리하세요. image·recording 응답에는 ETag와 Cache-Control: private, no-cache가 있습니다. 받은 ETag를 If-None-Match로 보내면 권한을 다시 확인한 뒤 본문 없는 304를 받습니다. voice(목소리 등록 녹음)는 no-store이며 ETag가 없습니다.',
    'binary',
    {
      503: 'MEDIA_UNAVAILABLE: 저장소에서 파일을 읽지 못함. 잠시 뒤 다시 시도하세요.',
    },
  ],
  MediaController_remove: [
    '파일 삭제',
    '업로드한 사용자 또는 가족 owner가 삭제합니다. 업로드한 사용자는 가족을 나간 뒤에도 자기 파일을 삭제할 수 있습니다. 관련 음성 권한과 동화 합성 결과가 무효화될 수 있습니다.',
    undefined,
    {
      403: 'MEDIA_OWNER_REQUIRED: 업로드한 사용자나 가족 owner가 아님',
      503: 'MEDIA_UNAVAILABLE: 파일 물리 삭제 실패; 접근은 이미 차단됐고 같은 DELETE로 다시 시도할 수 있음',
    },
  ],
  PlayController_recommend: [
    '아이 맞춤 놀이 추천',
    '아이 월령·시간·공간·준비물에 맞는 규칙 기반 추천을 최대 3개 생성합니다. materials를 생략하면 가족의 available 준비물을 사용하며 []는 준비물 없음을 뜻합니다. AI 연동 없이 동작합니다.',
    'PlayRecommendation',
    { ...conflict, 429: '추천 요청은 분당 30회로 제한됩니다.' },
  ],
  PlayController_get: [
    '저장된 놀이 추천 조회',
    '이전에 생성한 추천 조건·콘텐츠·점수·이유를 조회합니다.',
    'PlayRecommendation',
  ],
  PlayController_detail: [
    '놀이 상세 조회',
    '공개된 놀이 콘텐츠와 준비물·상세 정보를 조회합니다.',
    'CatalogItem',
  ],
  ActivitiesController_create: [
    '가족 활동 기록',
    activity,
    'Activity',
    {
      409: 'IDEMPOTENCY_CONFLICT(같은 키에 다른 내용) 또는 ALREADY_DELETED(이 키로 만든 기록이 이미 삭제됨. 같은 키로는 되살리지 않으므로 새 idempotencyKey를 사용)',
    },
  ],
  ActivitiesController_list: [
    '가족 활동 목록',
    '발생 시각 최신순으로 조회합니다. from은 포함, to는 미포함입니다. 다음 페이지는 응답의 불투명 nextCursor를 그대로 전달하세요.',
    'ActivityPage',
  ],
  ActivitiesController_get: [
    '활동 상세 조회',
    '가족 구성원이 활동 본문·사진 UUID·현재 버전을 조회합니다.',
    'Activity',
  ],
  ActivitiesController_update: [
    '활동 수정',
    '작성자 또는 owner가 최신 version과 변경할 필드만 보냅니다. photoMediaIds를 []로 보내면 사진 연결을 모두 해제합니다.',
    'Activity',
    { 403: '작성자 또는 owner만 수정 가능', ...version },
  ],
  ActivitiesController_remove: [
    '활동 삭제',
    '작성자 또는 owner가 query의 version에 현재 버전을 넣어 삭제합니다. 성공 응답 본문은 없습니다.',
    undefined,
    { 403: '작성자 또는 owner만 삭제 가능', ...version },
  ],
  OutingsController_list: [
    '나들이 장소 목록',
    '공개 장소를 조회합니다. 이동 필터 적용 후 UUID 오름차순으로 페이지를 나눕니다. 이동 필터를 생략하면 estimatedTravelMinutes는 null입니다. maxDurationMinutes는 장소 체류시간이며, 연령·체류시간 필터는 추천 검토가 끝난 장소만 포함합니다. ' +
      routeFilter,
    'PlacePage',
    {
      503: 'TRANSIT_NOT_CONFIGURED: 경로 제공자 키 미설정 또는 카카오가 키·API 권한·허용 IP를 거부(HTTP 401·403, 다시 시도해도 같음), TRANSIT_UNAVAILABLE: 경로 조회 실패·시간 초과·호출 속도 제한(시간 초과·연결 오류·5xx는 서버가 한 번 다시 호출한 뒤에도 실패한 경우), TRANSIT_BUSY: 요청 대기 한도 초과, TRANSIT_QUOTA_EXCEEDED: 선택한 이동수단의 서버 일일 호출 예산 또는 카카오 쿼터 소진(이동수단별로 따로 셉니다). 자동 반복 재시도 금지',
      404: 'STATION_NOT_FOUND: 기준역 없음',
      ...travelLimit,
    },
  ],
  OutingsController_get: [
    '나들이 장소 상세',
    '좌표·예약·요금·입장 조건·출처·검토 상태를 조회합니다. details.location이 null이면 지도 핀을 만들지 마세요. 미확인 값을 무료·전연령·예약 불필요로 해석하지 마세요.',
    'Place',
  ],
  OutingsController_recommend: [
    '아이 기준 장소 추천',
    'childId가 필수이며 월령은 저장된 생년월일로 서버에서 계산합니다. ageMonths 입력은 허용하지 않습니다. 검토가 끝난 장소가 없으면 빈 items와 검토 사유를 반환할 수 있습니다. liveProviderConnected는 외부 장소 카탈로그 연결 여부입니다. maxDurationMinutes로 장소 체류시간을 제한할 수 있습니다. ' +
      routeFilter,
    'PlaceRecommendations',
    {
      503: 'TRANSIT_NOT_CONFIGURED 또는 TRANSIT_UNAVAILABLE 또는 TRANSIT_BUSY 또는 TRANSIT_QUOTA_EXCEEDED. 카카오 경로 응답은 private, no-store이며 다음 검색에 재사용하거나 저장하지 않습니다.',
      404: '가족·아이 접근 권한 없음 또는 STATION_NOT_FOUND',
      ...travelLimit,
    },
  ],
  OutingsController_record: [
    '나들이 완료 기록',
    'outing 활동으로 저장합니다. 공개 장소 contentId 또는 직접 입력한 title 중 하나를 사용하세요. 나머지 입력 규칙은 가족 활동 기록과 같습니다.',
    'Activity',
    conflict,
  ],
  ReportsController_dashboard: [
    '가족 홈 대시보드',
    '가족·아이·한국 시간 오늘/이번 주 집계·최근 활동 최대 3개·최근 놀이 추천을 한 번에 조회합니다.',
    'Dashboard',
  ],
  ReportsController_report: [
    '주간 리포트',
    'Asia/Seoul 기준 월요일부터 다음 월요일 직전까지 집계합니다. weekOf를 생략하면 이번 주이며 활동이 없는 날도 daily 7개에 포함됩니다.',
    'WeeklyReport',
  ],
  StoriesController_list: [
    '동화 목록',
    '공개된 동화 카탈로그를 페이지로 조회합니다. 역할·문장 상세는 /stories/{id}에서 받습니다.',
    'CatalogPage',
  ],
  StoriesController_get: [
    '동화 상세와 문장',
    'roles와 position 순 sentences를 반환합니다. sentenceId/roleId는 배역·합성·녹음 API에 그대로 사용하세요. 이 API에는 legacy details 필드가 없습니다.',
    'Story',
  ],
  StoriesController_casting: [
    '동화 배역 조회',
    '미설정 상태는 version=0, updatedAt=null, assignments=[]입니다.',
    'StoryCasting',
  ],
  StoriesController_update: [
    '동화 배역 저장',
    '현재 version과 동화의 모든 역할을 한 번씩 배정한 assignments를 보냅니다. memberId는 같은 가족 구성원이어야 합니다. 배역 변경은 기존 합성 캐시를 무효화할 수 있습니다.',
    'StoryCasting',
    version,
  ],
  VoicesController_register: [
    '내 목소리 등록',
    '먼저 purpose=voice로 본인의 60~120초 PCM 16비트 모노 WAV를 업로드하세요. sampleMediaId와 consent=true, shareWithFamily=true가 필요합니다. 202는 접수 상태이며 ready가 될 때까지 조회하세요.',
    'Voice',
    {
      403: 'OWN_VOICE_SAMPLE_REQUIRED: 본인이 업로드한 준비된 샘플만 등록할 수 있습니다. 삭제한 목소리의 샘플은 함께 삭제되므로 새로 업로드해야 합니다.',
      409: 'IDEMPOTENCY_CONFLICT(같은 키에 다른 내용), VOICE_EXISTS(이미 등록된 목소리가 있음) 또는 ALREADY_DELETED(이 키로 등록했던 목소리가 삭제됨. 새 샘플과 새 키로 등록)',
      429: '등록 요청은 분당 10회로 제한됩니다.',
      ...ai,
    },
  ],
  VoicesController_list: [
    '가족 음성 목록',
    '가족 구성원이 삭제 완료되지 않은 음성 프로필 상태를 조회합니다. simulated=true는 테스트용 모의 결과입니다.',
    'Voice[]',
  ],
  VoicesController_get: [
    '음성 처리 상태 조회',
    '비동기 등록·삭제 상태를 조회합니다. 합성에는 ready 상태의 유효한 음성만 사용할 수 있습니다. 120초 넘게 registering에 머문 등록은 failed/TIMEOUT으로 바뀝니다.',
    'Voice',
    {
      503: 'VOICE_LOOKUP_FAILED: AI 서비스에서 상태를 확인하지 못함. 저장된 상태는 그대로이며 잠시 뒤 다시 조회하세요.',
    },
  ],
  VoicesController_retry: [
    '음성 등록 재시도',
    '음성 소유자가 failed 등록을 재시도합니다. 요청 body는 없으며 202로 현재 상태를 반환합니다. errorCode가 SAMPLE_TOO_SHORT 또는 SAMPLE_NOT_SPEECH인 등록은 같은 녹음으로 성공할 수 없으므로 409 VOICE_RETRY_NOT_ALLOWED입니다. 삭제한 뒤 새 녹음으로 등록하세요.',
    'Voice',
    {
      403: 'VOICE_OWNER_REQUIRED: 본인 음성만 등록 재시도 가능',
      409: 'VOICE_RETRY_NOT_ALLOWED: failed가 아니거나, 샘플이 없거나, 같은 녹음으로는 성공할 수 없는 실패',
      429: '재시도 요청은 분당 10회로 제한됩니다.',
      ...ai,
    },
  ],
  VoicesController_remove: [
    '음성 삭제·동의 철회',
    '소유자 또는 가족 owner가 음성 사용을 즉시 철회하고 외부 음성 삭제를 요청합니다. 요청이 받아들여지면 항상 200과 현재 상태를 반환합니다. state가 deleted면 외부 음성과 등록 녹음까지 삭제가 끝난 것이고, deletion_pending·deletion_failed면 사용은 이미 철회됐으며 외부 삭제가 남아 서버가 다시 시도합니다(같은 DELETE를 다시 보내도 됩니다). 이전에는 이 경우 503 VOICE_DELETE_FAILED였습니다.',
    'Voice',
  ],
  StoryJobsController_create: [
    '동화 음성 합성 요청',
    '동화 전체 배역과 각 구성원의 ready 음성이 필요합니다. 202로 작업을 반환하며 GET /story-jobs/{id}로 상태를 조회합니다. simulated=true인 결과에는 재생 가능한 음성이 없습니다. 같은 배역의 진행 중·완료·partial 작업이 있으면 그 작업을 돌려줍니다. 완성된 문장이 없는 failed 작업은 새 idempotencyKey에 돌려주지 않고 invalidated(errorCode=SUPERSEDED)로 바꾼 뒤 새 작업을 만듭니다. 같은 idempotencyKey의 재전송은 원래 작업을 돌려줍니다.',
    'StoryJob',
    {
      409: 'READY_CAST_VOICES_REQUIRED(모든 배역에 ready 목소리가 필요), STORY_UNAVAILABLE 또는 IDEMPOTENCY_CONFLICT',
      429: '합성 요청은 분당 20회로 제한됩니다.',
      ...ai,
    },
  ],
  StoryJobsController_get: [
    '합성 작업 상태 조회',
    '문장별 진행·오류·유효한 audioUrl을 조회합니다. completed만으로 재생하지 말고 audioReady를 확인하세요. 음성 철회·배역 변경·만료된 결과는 URL이 null이거나 작업이 invalidated가 됩니다. AI 서비스의 일시적인 조회 실패는 작업을 실패로 바꾸지 않고 마지막 상태를 그대로 돌려줍니다. 완료된 작업도 링크가 유효한 동안 주기적으로 AI 서비스에 확인하며, AI 서비스가 그 작업을 잃었으면 같은 ID로 다시 제출해 queued로 돌아가고 새 링크가 발급됩니다.',
    'StoryJob',
  ],
  StoryJobsController_retry: [
    '실패 문장 합성 재시도',
    '새 idempotencyKey를 보내 실패한 문장만 재시도합니다. 최대 3차 시도까지 가능하며 무효화된 작업은 새로 생성해야 합니다. 409 RETRY_LIMIT 뒤에는 새 idempotencyKey로 합성 요청을 다시 보내면 새 작업이 만들어집니다.',
    'StoryJob',
    {
      409: 'RETRY_LIMIT(이 작업의 재시도를 모두 사용) 또는 STORY_JOB_INVALIDATED(무효화된 작업; 새로 생성)',
      429: '재시도 요청은 분당 20회로 제한됩니다.',
      ...ai,
    },
  ],
  StoryPlaybackController_start: [
    '동화 읽기 시작',
    '아이와 동화를 지정해 개인 읽기 세션을 만듭니다. 같은 요청 키는 기존 세션을 반환합니다.',
    'ReadingSession',
    conflict,
  ],
  StoryPlaybackController_get: [
    '내 읽기 세션 조회',
    '세션을 시작한 사용자만 진행 상태를 조회할 수 있습니다.',
    'ReadingSession',
  ],
  StoryPlaybackController_progress: [
    '읽기 진행 저장',
    '최신 version, 문장 position, 누적 elapsedSeconds와 요청 키를 보냅니다. 위치·시간을 이전보다 줄일 수 없습니다. 진행은 클라이언트 보고값입니다.',
    'ReadingSession',
    version,
  ],
  StoryPlaybackController_complete: [
    '동화 읽기 완료',
    '마지막 문장까지 진행 저장하고 elapsedSeconds>0인 세션을 완료합니다. reaction과 선택 memo로 story 활동을 한 번 생성합니다. 중복 완료는 기존 결과를 반환합니다.',
    'ReadingSession',
    version,
  ],
  StoryPlaybackController_recording: [
    '문장별 가족 녹음 등록',
    'purpose=recording 미디어를 먼저 업로드하고 sentenceId, mediaId, shareWithFamily=true를 보냅니다. 본인이 업로드한 파일만 등록할 수 있습니다. 한 사람이 한 문장에 가지는 녹음은 하나입니다. 같은 문장을 다시 녹음해 등록하면 이전 녹음은 목록에서 빠지고 그 파일도 삭제됩니다.',
    'CreatedId',
    conflict,
  ],
  StoryPlaybackController_recordings: [
    '문장별 가족 녹음 목록',
    '현재 문장 내용과 일치하는 공유 동의된 녹음을 최신순으로 조회합니다. 사람·문장마다 하나만 있습니다(이 규칙 이전에 남은 중복은 최신 것이 먼저 옵니다). mediaId로 비공개 파일 다운로드 API를 호출하세요.',
    'StoryRecording[]',
  ],
  StoryPlaybackController_remove: [
    '내 녹음 연결 삭제',
    '본인이 등록한 문장 녹음 연결을 삭제합니다. 가족을 나간 뒤에도 본인 녹음은 삭제할 수 있습니다. 성공 응답 본문은 없습니다.',
  ],
  AccountsController_remove: [
    '회원 탈퇴',
    '현재 password 또는 새 Google idToken·challengeId 또는 브라우저 delete 목적에서 받은 googleReauthToken 중 하나와 confirm=true로 재인증합니다. 방식을 혼합하지 않으며 Google 증명은 이 계정에 연결된 subject와 일치해야 합니다. 브라우저 증명은 원래 세션·delete 목적에 묶여 있습니다. 세션은 즉시 폐기됩니다. 다른 구성원이 있는 가족의 마지막 owner는 권한을 이전해야 합니다. 응답의 id와 receipt를 보관하여 삭제 상태를 조회하세요. 계정은 이 요청에서 바로 삭제되고, 파일·외부 음성 정리는 최대 10초까지만 기다린 뒤 응답합니다. 정리가 남았으면 state가 pending이며 서버가 이어서 처리합니다. receipt는 이 응답에만 있고 계정이 사라진 뒤에는 인증할 수 없으므로 같은 요청을 다시 보내 receipt를 받을 수는 없습니다(401).',
    'AccountDeletionReceipt',
    {
      401: 'INVALID_CREDENTIALS: 재인증 비밀번호 또는 Google 계정이 맞지 않음. 세션은 유지됩니다. 토큰 자체가 유효하지 않으면 INVALID_TOKEN',
      409: 'TRANSFER_FAMILY_OWNERSHIP 또는 ACCOUNT_CHANGED_RETRY',
      503: 'GOOGLE_NOT_CONFIGURED: Google 재인증 설정 미완료',
      429: '탈퇴 요청은 분당 5회로 제한됩니다.',
    },
  ],
  AccountsController_status: [
    '탈퇴 후 삭제 상태',
    '로그인 토큰 대신 X-Deletion-Receipt 헤더에 탈퇴 응답의 receipt를 넣으세요. 영수증은 생성 후 30일간 유효하며 completed일 때 물리 삭제가 완료되었습니다.',
    'AccountDeletion',
  ],
  CommunityController_policy: [
    '공개 후기 정책 조회',
    '가족 구성원이 공개 공유 기능 활성 여부와 공개 범위를 확인합니다. enabled=false에서도 초안·미리보기는 사용할 수 있습니다.',
    'ReviewPolicy',
  ],
  CommunityController_preview: [
    '내 후기 공개 미리보기',
    '작성자이면서 해당 가족 구성원인 사용자만 조회합니다. 최종 공개 전 텍스트·선택 사진 수·version을 확인하세요.',
    'ReviewPreview',
  ],
  SharingController_draft: [
    '나들이 후기 초안 생성',
    '내가 작성한 가족 outing 활동으로 공개용 초안을 만듭니다. 같은 키·같은 본문 재시도는 기존 ID를 반환하며, 같은 키의 본문 변경은 IDEMPOTENCY_CONFLICT입니다. 새 키로 같은 활동에 중복 생성하면 REVIEW_ALREADY_EXISTS입니다. 응답 유실·다른 기기에서는 활동별 후기 조회로 기존 ID·version을 복구한 뒤 PATCH /reviews/{id}로 수정하세요. 제목·본문에 실명·연락처·정확한 나이·링크를 넣을 수 없습니다. 사진은 해당 활동에 연결된 내 이미지 중 최대 5개를 선택합니다.',
    'CreatedId',
    { ...conflict, 429: '공유 요청은 분당 20회로 제한됩니다.' },
  ],
  SharingController_byActivity: [
    '원본 활동에서 내 후기 이어쓰기 조회',
    '본인이 작성한 outing 활동의 기존 후기 ID·상태·version·문안·선택 photoMediaIds를 조회합니다. 다른 기기에서도 같은 계정이면 복구할 수 있고, 같은 가족의 관리자도 다른 작성자의 활동은 404입니다. 활성 후기가 없거나 삭제·철회된 경우 200 {review:null}; draft/published/hidden은 기존 정보를 반환합니다. draft는 조회한 ID·version으로 PATCH /reviews/{id}를 호출해 이어 쓰며, 동시 수정 409 발생 시 재조회합니다. 사진 ID는 인증된 비공개 미디어 API에서만 사용하며 기존 PATCH로 사진 선택은 변경할 수 없습니다. 공개 공유가 비활성화되어도 조회·초안 문안 수정이 가능합니다. 자동 공개·재생성·덮어쓰기는 하지 않습니다.',
    'ActivityReviewLookup',
    { 429: '공유 요청은 분당 20회로 제한됩니다.' },
  ],
  SharingController_publish: [
    '후기 공개',
    '미리보기의 최신 version과 consent=true를 보냅니다. 사진이 있으면 imageConsent=true도 필수입니다. 이미 공개된 글의 재요청은 현재 미리보기를 반환합니다.',
    'ReviewPreview',
    { ...version, ...sharing, 429: '공유 요청 횟수 초과' },
  ],
  ReviewFeedController_list: [
    '공개 후기 피드',
    '로그인 없이 공개된 후기만 최신 공개 시각순으로 조회합니다. 개인정보와 가족 내부 식별자는 반환하지 않습니다.',
    'PublicReviewPage',
    sharing,
  ],
  ReviewFeedController_get: [
    '공개 후기 상세',
    '로그인 없이 공개 중인 후기와 공개 이미지 상대 경로를 조회합니다. 숨김·철회·삭제된 후기는 조회할 수 없습니다.',
    'PublicReview',
    sharing,
  ],
  ReviewFeedController_image: [
    '공개 후기 이미지 다운로드',
    '공개 중인 후기의 정제된 WebP 바이너리를 반환합니다. JSON 응답이 아닙니다.',
    'image',
    sharing,
  ],
  ReviewInteractionsController_helpfulState: [
    '내 후기 도움 반응 조회',
    '현재 로그인 사용자의 helpful과 공개 helpfulCount를 같은 응답에서 조회합니다. 재로그인·다른 기기에서도 서버에 저장된 선택을 반환합니다. 공개 피드에는 개인 선택을 포함하지 않습니다.',
    'ReviewHelpfulState',
    { ...sharing, 429: '후기 상호작용 요청은 분당 60회로 제한됩니다.' },
  ],
  ReviewInteractionsController_helpful: [
    '후기에 도움돼요 표시',
    '본인 글에는 표시할 수 없습니다. 이미 표시했으면 그대로 유지하며 성공 본문은 없습니다.',
    undefined,
    {
      403: 'OWN_REVIEW_HELPFUL',
      ...sharing,
      429: '후기 상호작용 요청은 분당 60회로 제한됩니다.',
    },
  ],
  ReviewInteractionsController_unhelpful: [
    '도움돼요 해제',
    '이미 해제된 경우에도 성공하며 본문은 없습니다.',
    undefined,
    { 429: '후기 상호작용 요청 횟수 초과' },
  ],
  ReviewInteractionsController_edit: [
    '내 후기 수정',
    '작성자가 최신 version과 제목·본문·동네·consent=true를 보냅니다. draft/published만 수정 가능하며 공개 글 수정에는 공유 기능 활성화가 필요합니다.',
    'ReviewPreview',
    { ...version, ...sharing, 429: '후기 상호작용 요청 횟수 초과' },
  ],
  ReviewInteractionsController_remove: [
    '내 후기 삭제',
    '작성자가 현재 version을 query로 전달합니다. 공개 접근은 즉시 철회되고 204를 반환합니다. 이미지 파일을 바로 지우지 못해도 삭제는 완료된 것이며 남은 파일은 서버가 다시 지웁니다(이전에는 이 경우 503 PUBLIC_MEDIA_DELETE_PENDING이었습니다).',
    undefined,
    {
      ...version,
      429: '후기 상호작용 요청 횟수 초과',
    },
  ],
  ReviewInteractionsController_mine: [
    '내 후기 목록',
    '현재 소속 가족에서 내가 작성한 후기를 상태별로 확인합니다. 생성 시각 최신순이며 불투명 cursor를 사용합니다.',
    'MyReviewPage',
    { 429: '후기 상호작용 요청 횟수 초과' },
  ],
  ReviewReportController_report: [
    '공개 후기 신고',
    '본인 글은 신고할 수 없습니다. 한 사용자·후기당 같은 신고 내용은 기존 접수를 반환하며 내용 변경은 충돌입니다.',
    'ReviewReport',
    {
      403: 'OWN_REVIEW_REPORT',
      ...conflict,
      ...sharing,
      429: '신고 요청은 분당 10회로 제한됩니다.',
    },
  ],
  ReviewModerationController_history: [
    '후기 운영 이력 (관리자)',
    'community_admins에 등록된 관리자만 감사 이력을 최신순으로 조회합니다.',
    'ModerationEventPage',
    { 403: 'COMMUNITY_ADMIN_REQUIRED' },
  ],
  ReviewModerationController_list: [
    '신고 목록 (관리자)',
    '관리자가 state 필터와 cursor로 신고 목록을 조회합니다.',
    'AdminReportPage',
    { 403: 'COMMUNITY_ADMIN_REQUIRED' },
  ],
  ReviewModerationController_moderate: [
    '후기 숨김·복구 (관리자)',
    '관리자가 최신 version과 사유로 published→hidden 또는 hidden→published 처리합니다. 복구는 공개 기능 활성화와 원본·개인정보 재검증을 통과해야 합니다.',
    'ModerationResult',
    { 403: 'COMMUNITY_ADMIN_REQUIRED', ...version, ...sharing },
  ],
  ReviewModerationController_resolve: [
    '신고 처리 (관리자)',
    '관리자가 open 신고의 최신 version으로 resolved/dismissed 처리하고 메모를 남깁니다.',
    'ReportResolution',
    { 403: 'COMMUNITY_ADMIN_REQUIRED', ...version },
  ],
  HealthController_check: [
    '서버 상태 확인',
    '인증 없이 서버의 기본 응답 상태를 확인합니다. DB·AI·스토리지 전체의 상태 점검 결과는 아닙니다. 호스팅의 health check는 이 경로를 사용합니다.',
    'Health',
  ],
  HealthController_ready: [
    '서버와 DB 준비 상태 확인',
    '인증 없이 호출합니다. DB가 2초 안에 응답하면 200, 아니면 503입니다. 호스팅의 health check로 쓰지 마세요. DB가 잠시 느릴 때 정상 프로세스가 재시작됩니다. AI·스토리지 상태는 포함하지 않습니다.',
    'HealthReady',
    {
      503: 'DATABASE_UNAVAILABLE: DB가 응답하지 않음',
      429: '분당 30회로 제한됩니다.',
    },
  ],
};
