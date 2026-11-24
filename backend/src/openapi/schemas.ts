import type { SchemaObject as OpenApiSchema } from '@nestjs/swagger';
export type SchemaObject = OpenApiSchema & { $ref?: string };

export const exampleId = '11111111-1111-4111-8111-111111111111';
export const exampleTime = '2026-11-18T09:00:00.000Z';
export const ref = (name: string): SchemaObject => ({
  $ref: `#/components/schemas/${name}`,
});
export const text = (description: string, example = '예시'): SchemaObject => ({
  type: 'string',
  description,
  example,
});
export const integer = (
  description: string,
  example = 1,
  minimum = 0,
): SchemaObject => ({ type: 'integer', description, example, minimum });
export const boolean = (
  description: string,
  example = false,
): SchemaObject => ({ type: 'boolean', description, example });
export const uuid = (description = '리소스 UUID'): SchemaObject => ({
  ...text(description, exampleId),
  format: 'uuid',
});
export const timestamp = (
  description = 'ISO 8601 시각 (UTC)',
): SchemaObject => ({ ...text(description, exampleTime), format: 'date-time' });
export const date = (description = 'YYYY-MM-DD 날짜'): SchemaObject => ({
  ...text(description, '2026-11-18'),
  format: 'date',
});
export const choice = (
  description: string,
  values: string[],
): SchemaObject => ({ ...text(description, values[0]), enum: values });
export const nullable = (schema: SchemaObject): SchemaObject =>
  schema.$ref
    ? {
        oneOf: [schema, { type: 'object', nullable: true, enum: [null] }],
        description: '값이 없으면 null',
      }
    : { ...schema, nullable: true };
export const array = (
  items: SchemaObject,
  description = '목록; 결과가 없으면 []',
): SchemaObject => ({ type: 'array', description, items });
export const object = (
  properties: Record<string, SchemaObject>,
  description: string,
  required = Object.keys(properties),
): SchemaObject => ({
  type: 'object',
  description,
  properties,
  required,
  additionalProperties: false,
});
const ns = (description: string) => nullable(text(description));
const kind = choice('활동 종류', ['play', 'outing', 'story', 'memory']);
const reaction = choice('아이의 반응', ['즐거워요', '괜찮아요', '아쉬워요']);
const role = choice('가족 권한', ['owner', 'member']);
const reviewState = choice('후기 상태', [
  'draft',
  'published',
  'hidden',
  'withdrawn',
  'deleted',
]);
const reportState = choice('신고 상태', ['open', 'resolved', 'dismissed']);
const ageBand = choice('공개용 만 나이 구간 (세)', ['0-2', '3-5', '6-8', '9+']);
const page = (item: string, uuidCursor = false) =>
  object(
    {
      items: array(ref(item)),
      nextCursor: nullable(
        uuidCursor
          ? uuid('다음 페이지 cursor; 마지막이면 null')
          : text(
              '서버가 발급한 불투명 cursor; 수정 없이 전달, 마지막이면 null',
              Buffer.from(
                JSON.stringify({ time: exampleTime, id: exampleId }),
              ).toString('base64url'),
            ),
      ),
    },
    '페이지 응답. 다음 요청에 nextCursor를 cursor로 전달합니다.',
  );
const catalog = {
  id: uuid('콘텐츠 UUID'),
  kind: choice('콘텐츠 종류', ['play', 'story', 'place']),
  title: text('제목', '가족과 함께하는 활동'),
  description: text('소개', '아이와 함께 즐길 수 있는 활동입니다.'),
  minAgeMonths: nullable(
    integer('최소 권장 월령; 장소의 미확인 값은 null', 36),
  ),
  maxAgeMonths: nullable(
    integer('최대 권장 월령; 장소의 미확인 값은 null', 84),
  ),
  durationMinutes: nullable(
    integer('소요 시간 (분); 장소의 미확인 값은 null', 30, 1),
  ),
  requiredSupplies: array(text('준비물 이름', '색종이')),
  neighborhood: ns('동네; 미지정이면 null'),
  source: text('데이터 출처', 'AIRANG catalog'),
  developmentOnly: boolean('개발용 데이터 여부'),
  updatedAt: timestamp('콘텐츠 최종 수정 시각'),
};
const activity = {
  id: uuid('활동 UUID'),
  kind,
  contentId: nullable(uuid('연결된 콘텐츠 UUID; 직접 기록은 null')),
  title: text('기록 제목', '공원 나들이'),
  childId: uuid('아이 UUID'),
  childIds: array(uuid('함께 참여한 아이 UUID')),
  childName: text('기록 당시 아이 별명', '별이'),
  authorId: nullable(uuid('작성자 UUID; 탈퇴 시 null')),
  authorName: text('기록 당시 작성자 이름', '보호자'),
  durationSeconds: integer('활동 시간 (초)', 1800, 1),
  reaction,
  memo: text('메모 (최대 200자)', '즐겁게 산책했어요.'),
  neighborhood: ns('동네; 미지정이면 null'),
  happenedAt: timestamp('활동 발생 시각'),
  createdAt: timestamp('기록 생성 시각'),
  updatedAt: timestamp('기록 수정 시각'),
  version: integer('수정·삭제 시 그대로 전달할 현재 버전', 1, 1),
  photoMediaIds: array(
    uuid('가족 미디어 UUID'),
    '표시 가능한 사진 UUID 목록 (최대 5개)',
  ),
};
const totals = {
  activityCount: integer('활동 수', 0),
  durationSeconds: integer('활동 시간 합계 (초)', 0),
  activeDays: integer('활동한 날짜 수', 0),
  byKind: object(
    Object.fromEntries(
      ['play', 'outing', 'story', 'memory'].map((k) => [
        k,
        integer(`${k} 활동 수`, 0),
      ]),
    ),
    '종류별 활동 수',
  ),
  reactions: object(
    Object.fromEntries(
      ['즐거워요', '괜찮아요', '아쉬워요'].map((k) => [
        k,
        integer(`${k} 반응 수`, 0),
      ]),
    ),
    '반응별 활동 수',
  ),
};
const publicText = {
  title: text('공개 제목', '함께 걷기 좋은 곳'),
  body: text(
    '공개 본문; 개인정보·연락처·링크 제외',
    '산책하며 즐거운 시간을 보냈어요.',
  ),
  neighborhood: text('구·동 단위 지역', '동작구'),
  ageBand,
  authorAlias: {
    ...text('고정 익명 표시 이름', '나들이 이웃'),
    enum: ['나들이 이웃'],
  },
};
const deletion = {
  state: choice('삭제 처리 상태; failed는 서버 재처리 대상', [
    'pending',
    'completed',
    'failed',
  ]),
  errorCode: ns('실패 코드; 정상이면 null'),
  createdAt: timestamp(),
  completedAt: nullable(timestamp('물리 삭제 완료 시각; 미완료면 null')),
};

// Explicit wire contracts for SQL/adapter responses that Nest cannot infer from return types.
export const responseSchemas: Record<string, SchemaObject> = {
  AuthOptions: object(
    {
      googleEnabled: boolean('Google 로그인 사용 가능 여부'),
      googleBrowserEnabled: boolean(
        '브라우저 로그인과 HTTPS 앱 복귀 설정 완료 여부; Android 브라우저 버튼은 이 값 사용',
      ),
      googleClientId: nullable(
        text(
          'Credential Manager에 사용할 Google web client ID',
          '123-example.apps.googleusercontent.com',
        ),
      ),
      passwordResetEnabled: boolean('메일 재설정 사용 가능 여부'),
      registrationEnabled: boolean('현재 문서로 신규 가입 가능 여부'),
      policies: array(
        object(
          {
            id: choice('약관 식별자', ['terms', 'privacy', 'marketing']),
            title: text('문서 제목', '이용약관'),
            version: text('문서 버전', '2026-11-19'),
            url: text('정식 문서 HTTPS URL', 'https://example.com/terms'),
            required: boolean('필수 동의 여부', true),
          },
          '현재 게시된 문서',
        ),
      ),
    },
    '로그인 전 서버 기능·정식 정책 메타데이터',
  ),
  GoogleChallenge: object(
    {
      id: uuid('challengeId로 전달'),
      nonce: text(
        'Credential Manager setNonce에 전달할 일회용 값',
        'N'.repeat(43),
      ),
      expiresAt: timestamp('5분 후 만료'),
    },
    'Google 로그인 nonce',
  ),
  GoogleBrowserStart: object(
    {
      authorizationUrl: text(
        '외부 브라우저로 열 Google 인증 URL. state/nonce 포함; 로그·공유·영구 저장 금지',
        'https://accounts.google.com/o/oauth2/v2/auth?client_id=123-example.apps.googleusercontent.com&response_type=code',
      ),
      expiresIn: integer('인증 시도 만료까지 초', 600),
    },
    'Google 외부 브라우저 인증 시작 결과',
  ),
  GoogleBrowserReauth: object(
    {
      reauthToken: text(
        '현재 사용자·세션·목적에 묶인 단회 재인증 증명. URL에 넣지 않음',
        'A'.repeat(43),
      ),
      expiresIn: integer('재인증 증명 유효 시간(초)', 120),
      purpose: choice('재인증 용도', ['link', 'delete']),
    },
    '현재 계정·세션·목적에 묶인 단회 재인증 증명',
  ),
  GoogleBrowserExchange: {
    oneOf: [ref('TokenResponse'), ref('GoogleBrowserReauth')],
    description:
      'login 목적은 기존 로그인 세션, link/delete 목적은 재인증 증명',
  },
  GoogleLinked: object(
    { linked: { ...boolean('연결 성공', true), enum: [true] } },
    'Google 연결 결과',
  ),
  AuthMethods: object(
    {
      passwordEnabled: boolean('비밀번호 사용 가능 여부', true),
      googleLinked: boolean('Google 연결 여부'),
    },
    '내 인증 수단',
  ),
  ResetAccepted: object(
    {
      accepted: { ...boolean('요청 접수', true), enum: [true] },
      message: text(
        '계정 유무와 관계없는 동일 안내',
        '가입된 이메일이라면 재설정 안내를 요청했습니다. 도착하지 않으면 잠시 후 다시 시도해주세요.',
      ),
    },
    '메일 발송 완료나 계정 존재를 의미하지 않습니다.',
  ),
  PolicyHistory: object(
    {
      items: array(
        object(
          {
            policyId: choice('문서 id', ['terms', 'privacy', 'marketing']),
            version: text('제출한 문서 버전', '2026-11-19'),
            accepted: boolean('실제 동의 여부', true),
            url: text('동의 당시 문서 URL', 'https://example.com/terms'),
            recordedAt: timestamp('서버가 기록한 동의 시각'),
          },
          '변경되지 않는 약관 동의 이력',
        ),
      ),
    },
    '내 약관 동의 이력',
  ),
  PlaceAreas: object(
    {
      items: array(
        object(
          {
            district: text('주소에서 확인된 구/군', '동작구'),
            placeCount: integer('해당 지역 게시 장소 수', 52),
            unassignedNeighborhoodCount: integer('동 이름 미확인 장소 수', 0),
            neighborhoods: array(
              object(
                {
                  name: text('저장된 동 이름', '상도동'),
                  placeCount: integer('해당 동 장소 수', 1),
                },
                '동별 건수',
              ),
            ),
          },
          '지역별 조회 선택값',
        ),
      ),
      unassignedDistrictCount: integer(
        '구/군 주소도 확인되지 않은 게시 장소 수',
        0,
      ),
    },
    '게시 장소의 실제 지역 집계; 총 건수는 각 지역 placeCount와 unassignedDistrictCount의 합',
  ),
  InvitePreview: object(
    {
      familyId: uuid('초대받은 가족 UUID'),
      familyName: text('초대받은 가족 이름', '우리 가족'),
      role,
      expiresAt: timestamp('초대 만료 시각'),
      alreadyMember: boolean('이미 가족 구성원인지 여부'),
    },
    '참여 전 미리보기. 구성원 개인정보·토큰을 반환하지 않습니다.',
  ),
  ExtendedProfile: object(
    {
      id: uuid('내 UUID'),
      email: text('이메일', 'parent@example.com'),
      displayName: text('표시 이름', '보호자'),
      addressAs: text('가족 안 호칭; 미설정은 빈 문자열', '엄마'),
      neighborhood: text('선택 동네; 미설정은 빈 문자열', '동작구'),
    },
    '보호자 프로필',
  ),
  ApiError: object(
    {
      statusCode: integer('HTTP 상태 코드', 400),
      code: text('클라이언트 분기용 오류 코드', 'INVALID_REQUEST'),
      message: {
        description:
          '오류 설명 또는 필드 검증 오류 목록; 5xx는 내부 상세를 숨깁니다.',
        oneOf: [
          text('오류 설명', 'Request failed'),
          array(text('필드 검증 오류', 'email must be an email')),
        ],
      },
    },
    '모든 API의 공통 오류 형식',
  ),
  Health: object(
    {
      status: { ...text('서버 상태', 'ok'), enum: ['ok'] },
      service: {
        ...text('서비스 이름', 'airang-backend'),
        enum: ['airang-backend'],
      },
    },
    '서버 응답 상태; 외부 AI 상태를 의미하지 않습니다.',
  ),
  HealthReady: object(
    {
      status: { ...text('서버 상태', 'ok'), enum: ['ok'] },
      service: {
        ...text('서비스 이름', 'airang-backend'),
        enum: ['airang-backend'],
      },
      database: { ...text('DB 응답 상태', 'ok'), enum: ['ok'] },
    },
    '서버와 DB가 요청을 처리할 수 있는 상태',
  ),
  Family: object(
    { id: uuid('가족 UUID'), name: text('가족 이름', '우리 가족') },
    '가족',
  ),
  FamilyMembership: object(
    { id: uuid('가족 UUID'), name: text('가족 이름', '우리 가족'), role },
    '내가 속한 가족과 내 권한',
  ),
  FamilyDetail: object(
    {
      id: uuid('가족 UUID'),
      name: text('가족 이름', '우리 가족'),
      members: array(
        object(
          {
            userId: uuid('회원 UUID'),
            displayName: text('표시 이름', '보호자'),
            role,
          },
          '가족 구성원',
        ),
      ),
    },
    '가족과 구성원',
  ),
  FamilyInvite: object(
    {
      id: uuid('초대 UUID'),
      expiresAt: timestamp('초대 만료 시각'),
      token: {
        ...text(
          '수락 API에 전달할 일회용 초대 토큰. 생성 시에만 반환됩니다.',
          'A'.repeat(43),
        ),
        minLength: 43,
        maxLength: 43,
      },
    },
    '생성된 초대',
  ),
  ReviewHelpfulState: object(
    {
      reviewId: uuid('공개 후기 UUID'),
      helpful: boolean('현재 로그인 사용자가 도움돼요를 선택했는지 여부'),
      helpfulCount: integer('공개 도움돼요 총수', 0),
    },
    '내 반응과 공개 총수. 개인 반응은 인증된 조회에서만 반환됩니다.',
  ),
  FavoriteStatus: object(
    {
      contentId: uuid('조회한 공개 콘텐츠 UUID'),
      favorite: boolean('조회 범위에서 찜한 상태인지 여부'),
    },
    '개인 또는 경로의 가족 범위에 대한 찜 단건 상태',
  ),
  AcceptedInvite: object(
    { familyId: uuid('가입한 가족 UUID') },
    '초대 수락 결과',
  ),
  InviteStatus: object(
    {
      id: uuid('초대 UUID'),
      role,
      state: choice('서버 기준 초대 상태', [
        'active',
        'used',
        'expired',
        'revoked',
      ]),
      expiresAt: timestamp('만료 시각'),
      usedAt: nullable(timestamp('수락 시각')),
      revokedAt: nullable(timestamp('취소 시각')),
    },
    '관리자용 초대 상태. 토큰·해시·수락자 개인정보를 반환하지 않습니다.',
  ),
  InviteStatusPage: object(
    {
      items: array(ref('InviteStatus')),
      nextCursor: nullable(text('다음 페이지 불투명 cursor')),
    },
    '초대 상태 페이지',
  ),
  Child: object(
    {
      id: uuid('아이 UUID'),
      nickname: text('별명', '별이'),
      birthDate: date('생년월일; 미래 날짜 불가'),
    },
    '가족 아이 프로필',
  ),
  Supply: object(
    {
      id: uuid('준비물 UUID'),
      name: text('준비물 이름', '색종이'),
      available: boolean('현재 사용 가능 여부', true),
    },
    '가족 준비물',
  ),
  UserSettings: object(
    {
      notificationsEnabled: boolean(
        '알림 수신 선호값; 푸시 전달은 미제공',
        true,
      ),
      weeklyReportEnabled: boolean(
        '주간 리포트 수신 선호값; 정기 발송은 미제공',
        true,
      ),
      locale: choice('저장된 언어 선호값; 앱 UI 번역과 별개', ['ko', 'en']),
    },
    '사용자 설정',
  ),
  CatalogItem: object(
    { ...catalog, details: ref('CatalogDetails') },
    '공개된 콘텐츠. 상세 details 구조는 종류에 따라 다릅니다.',
  ),
  CatalogDetails: {
    type: 'object',
    description:
      'kind=place는 PlaceDetails를 참고하세요. play에는 category/space/steps, story에는 기존 역할·문장 데이터가 포함될 수 있습니다. 동화 화면은 /stories/{id}의 정규화된 roles/sentences를 사용하세요.',
    properties: {
      category: text('활동 분류', '미술'),
      space: choice('활동 공간', ['실내', '실외']),
      steps: array(text('진행 단계', '색종이를 접어 보세요.')),
      location: nullable(ref('PlaceLocation')),
      reservation: ref('PlaceReservation'),
      eligibility: ref('PlaceEligibility'),
      verification: ref('PlaceVerification'),
      recommendation: ref('PlaceRecommendationPolicy'),
    },
    additionalProperties: true,
    example: {
      category: '미술',
      space: '실내',
      steps: ['색종이를 접어 보세요.'],
    },
  },
  Place: object(
    {
      ...catalog,
      kind: { ...text('장소 콘텐츠', 'place'), enum: ['place'] },
      details: ref('PlaceDetails'),
      estimatedTravelMinutes: nullable(
        integer(
          '선택한 출발 위치·이동수단 기준 예상 이동시간(분 단위 올림). 출발지와 같은 지점은 0. 이동 필터를 생략하면 null',
          30,
        ),
      ),
    },
    '장소. 확인되지 않은 연령·시간·요금은 추정하지 않습니다.',
    [...Object.keys(catalog), 'details'],
  ),
  TravelOrigin: object(
    {
      id: text('출발 위치 검색 결과의 불투명 식별자', 'place:123456'),
      name: text('주소 또는 장소 이름', '예시시청'),
      address: text('검색 결과를 구분하기 위한 주소', '예시시 시청길 11'),
      latitude: {
        type: 'number',
        minimum: -90,
        maximum: 90,
        example: 37.8813,
        description: '출발 위치의 WGS84 위도',
      },
      longitude: {
        type: 'number',
        minimum: -180,
        maximum: 180,
        example: 127.7298,
        description: '출발 위치의 WGS84 경도',
      },
    },
    '주소·장소 검색에서 선택할 수 있는 출발 위치',
  ),
  TravelOriginSearch: object(
    { items: array(ref('TravelOrigin')) },
    '출발 위치 검색 결과. 결과가 없으면 items가 비어 있습니다.',
  ),
  TransitStation: object(
    {
      id: text(
        '공식 역 목록의 krrail: 접두사 ID; originStationId로 전달. 역명·좌표 변경과 독립적인 노선·역 식별자',
        'krrail:20c8c8884578bb97a67509a6',
      ),
      name: text('역 이름', '예시역'),
      line: text(
        '선택한 역의 노선명; 환승 노선은 별도 ID일 수 있음',
        '예시노선',
      ),
      longitude: {
        type: 'number',
        minimum: -180,
        maximum: 180,
        example: 127.027,
        description: 'WGS84 역 경도',
      },
      latitude: {
        type: 'number',
        minimum: -90,
        maximum: 90,
        example: 37.497,
        description: 'WGS84 역 위도',
      },
    },
    '정확한 출발 좌표를 가진 역; 동네 별칭과 다릅니다.',
  ),
  TransitStationSearch: object(
    { items: array(ref('TransitStation')) },
    '역 검색 결과. 같은 이름은 노선과 ID로 구분합니다.',
  ),
  CatalogPage: page('CatalogItem', true),
  PlacePage: page('Place', true),
  ActivityPage: page('Activity'),
  Activity: object(activity, '가족 활동 기록'),
  PlaceRecommendations: object(
    {
      ...(page('Place', true).properties as Record<string, SchemaObject>),
      method: {
        ...text('추천 방식', 'catalog-filter-v1'),
        enum: ['catalog-filter-v1'],
      },
      liveProviderConnected: boolean('실시간 외부 장소 제공자 연결 여부'),
      catalogAvailable: boolean('공개 장소 데이터 존재 여부', true),
      recommendationReviewRequired: boolean(
        '연령·시간 조건 검토가 남은 장소 존재 여부',
        true,
      ),
      emptyReason: nullable(
        choice('빈 결과 사유; 결과가 있으면 null', [
          'PLACE_DATA_NOT_CONFIGURED',
          'PLACE_RECOMMENDATION_REVIEW_REQUIRED',
          'NO_MATCHING_PLACES',
        ]),
      ),
    },
    '아이 생년월일 기준 필터 결과. 현재 조사 장소는 검토 중이므로 items가 비어 있을 수 있습니다.',
  ),
  PlayRecommendation: object(
    {
      id: uuid('추천 결과 UUID'),
      conditions: object(
        {
          childId: uuid(),
          ageMonths: integer('서버에서 계산한 월령', 48),
          minutes: integer('허용 시간 (분)', 30, 1),
          mood: choice('기분', ['보통', '활발', '차분']),
          space: choice('공간', ['실내', '실외']),
          materials: array(text('사용 가능한 준비물', '색종이')),
          variation: integer('추천 변형 번호', 0),
        },
        '추천에 실제 적용된 조건',
      ),
      createdAt: timestamp(),
      method: {
        ...text('추천 방식 (AI 생성 아님)', 'rule-based-v1'),
        enum: ['rule-based-v1'],
      },
      items: array(
        object(
          {
            ...catalog,
            details: ref('CatalogDetails'),
            score: {
              type: 'integer',
              description: '규칙 기반 점수 (음수 가능)',
              example: 70,
            },
            reasons: array(text('추천 이유', '아이의 월령에 맞아요.')),
          },
          '점수와 이유를 포함한 놀이',
        ),
        '최대 3개; 조건에 맞는 놀이가 없으면 []',
      ),
    },
    '저장된 놀이 추천 결과',
  ),
  WeeklyReport: object(
    {
      timezone: { ...text('집계 시간대', 'Asia/Seoul'), enum: ['Asia/Seoul'] },
      method: {
        ...text('집계 방식', 'activity-aggregate-v1'),
        enum: ['activity-aggregate-v1'],
      },
      weekStart: date('월요일 시작일 (포함)'),
      weekEndExclusive: date('다음 월요일 (미포함)'),
      generatedAt: timestamp(),
      ...totals,
      daily: {
        ...array(
          object(
            {
              date: date(),
              activityCount: integer('활동 수', 0),
              durationSeconds: integer('활동 시간 (초)', 0),
            },
            '하루 집계',
          ),
        ),
        minItems: 7,
        maxItems: 7,
      },
      byChild: array(
        object(
          {
            childId: uuid(),
            childName: text('아이 별명', '별이'),
            activityCount: integer('활동 수', 0),
            durationSeconds: integer('활동 시간 (초)', 0),
          },
          '아이별 집계',
        ),
      ),
    },
    '한국 시간 월요일 시작 한 주의 활동 집계',
  ),
  Dashboard: object(
    {
      family: object(
        {
          id: uuid(),
          name: text('가족 이름', '우리 가족'),
          memberCount: integer('구성원 수', 1, 1),
        },
        '가족 요약',
      ),
      children: array(ref('Child')),
      today: object({ date: date('한국 시간 오늘'), ...totals }, '오늘 집계'),
      weekly: ref('WeeklyReport'),
      recentActivities: array(
        object(
          Object.fromEntries(
            [
              'id',
              'kind',
              'title',
              'childName',
              'authorName',
              'durationSeconds',
              'happenedAt',
            ].map((k) => [k, activity[k as keyof typeof activity]]),
          ),
          '최근 활동 요약',
        ),
        '최근 활동 최대 3개',
      ),
      latestRecommendation: nullable(
        object(
          { id: uuid(), createdAt: timestamp() },
          '마지막 놀이 추천; 없으면 null',
        ),
      ),
    },
    '홈 화면 데이터',
  ),
  Media: object(
    {
      id: uuid('미디어 UUID'),
      purpose: choice('업로드 목적', ['image', 'voice', 'recording']),
      contentType: choice('정제 후 MIME 타입', ['image/webp', 'audio/wav']),
      bytes: integer('정제 후 파일 크기 (바이트)', 1024, 1),
      createdAt: timestamp(),
    },
    '비공개 미디어 메타데이터. 파일은 /media/{id}/content에서 별도로 받습니다.',
  ),
  Story: object(
    {
      ...catalog,
      kind: { ...text('동화 콘텐츠', 'story'), enum: ['story'] },
      roles: array(
        object(
          {
            roleId: text('역할 식별자', 'narrator'),
            name: text('역할 이름', '해설'),
          },
          '동화 역할',
        ),
      ),
      sentences: array(
        object(
          {
            sentenceId: text('문장 식별자', 's1'),
            roleId: text('담당 역할 식별자', 'narrator'),
            position: integer('0부터 시작하는 순서', 0),
            text: text('문장', '어느 날 작은 토끼가 길을 나섰어요.'),
          },
          '동화 문장',
        ),
      ),
    },
    '정규화된 동화 상세 (details 필드 없음)',
  ),
  StoryCasting: object(
    {
      storyId: uuid('동화 UUID'),
      version: integer('현재 배역 버전; 최초 미설정은 0', 0),
      updatedAt: nullable(timestamp()),
      assignments: array(ref('CastingAssignmentDto')),
    },
    '동화 역할별 가족 구성원 배정',
  ),
  Voice: object(
    {
      id: uuid('음성 프로필 UUID'),
      ownerId: nullable(uuid('음성 소유자 UUID; 탈퇴 처리 중 null 가능')),
      state: choice('음성 상태', [
        'registering',
        'pending',
        'ready',
        'failed',
        'deletion_pending',
        'deletion_failed',
        'deleted',
      ]),
      errorCode: ns(
        '실패 코드; 정상은 null. 예: SAMPLE_TOO_SHORT(60초 미만), SAMPLE_NOT_SPEECH(말소리가 없는 녹음), QUOTA_EXCEEDED, TIMEOUT. SAMPLE_* 는 같은 녹음으로 재시도할 수 없어 새 녹음이 필요합니다.',
      ),
      adapterMode: choice('외부 AI 연동 모드', ['mock', 'http']),
      generation: integer('음성 세대; 변경 시 기존 합성 작업 무효화', 1, 1),
      createdAt: timestamp(),
      updatedAt: timestamp(),
      simulated: boolean('mock 결과 여부; true는 실제 음성 생성 아님', true),
    },
    '음성 프로필 상태',
  ),
  StoryJob: object(
    {
      id: uuid('합성 작업 UUID'),
      storyId: uuid('동화 UUID'),
      state: choice('작업 상태', [
        'queued',
        'running',
        'partial',
        'completed',
        'failed',
        'invalidated',
      ]),
      errorCode: ns(
        '오류 코드; 없으면 null. invalidated의 예: CACHE_EXPIRED(만료), SOURCE_CHANGED(배역·본문 변경), VOICE_REVOKED(목소리 삭제), SUPERSEDED(실패한 작업이 새 요청의 작업으로 대체됨)',
      ),
      adapterMode: choice('AI 연동 모드', ['mock', 'http']),
      attemptNumber: { ...integer('시도 횟수 (최대 3)', 1, 1), maximum: 3 },
      expiresAt: nullable(timestamp('생성 음성 만료 시각')),
      createdAt: timestamp(),
      simulated: boolean('mock 결과 여부', true),
      audioReady: boolean(
        '실제 HTTP AI 결과가 완료되고 모든 문장 URL이 유효할 때만 true',
      ),
      sentences: array(
        object(
          {
            sentenceId: text('문장 식별자', 's1'),
            position: integer('0부터 시작하는 순서', 0),
            state: choice('문장 상태', ['pending', 'completed', 'failed']),
            errorCode: ns('문장 오류 코드'),
            audioUrl: nullable({
              ...text(
                '재생 URL. mock/만료/무효화 상태는 null',
                'https://audio.example.test/s1.wav',
              ),
              format: 'uri',
            }),
            expiresAt: nullable(timestamp()),
          },
          '문장별 합성 결과',
        ),
      ),
    },
    '비동기 동화 합성 작업. audioReady 확인 후 재생하세요.',
  ),
  ReadingSession: object(
    {
      id: uuid('읽기 세션 UUID'),
      childId: uuid(),
      storyId: uuid(),
      position: integer('마지막 읽은 문장의 0 기반 위치', 0),
      elapsedSeconds: integer('클라이언트가 보고한 누적 읽기 시간 (초)', 0),
      version: integer('진행 저장 시 전달할 현재 버전', 1, 1),
      activityId: nullable(uuid('완료로 생성된 활동 UUID')),
      completedAt: nullable(timestamp()),
      updatedAt: timestamp(),
      progressSource: {
        ...text(
          '진행 정보 출처; 서버가 재생을 검증한 값 아님',
          'client-reported',
        ),
        enum: ['client-reported'],
      },
    },
    '읽기 진행 상태',
  ),
  CreatedId: object({ id: uuid('생성된 리소스 UUID') }, '생성 결과'),
  StoryRecording: object(
    {
      id: uuid('녹음 UUID'),
      sentenceId: text('문장 식별자', 's1'),
      mediaId: uuid('recording 목적 미디어 UUID'),
      recordedBy: uuid('녹음한 회원 UUID'),
      consentedAt: timestamp('가족 공유 동의 시각'),
    },
    '현재 문장과 일치하는 가족 녹음',
  ),
  AccountDeletion: object(deletion, '탈퇴 후 삭제 처리 현황'),
  AccountDeletionReceipt: object(
    {
      id: uuid('삭제 요청 UUID'),
      receipt: text(
        '30일간 상태 조회에 사용할 비밀 영수증. 안전하게 보관하세요.',
        'D'.repeat(43),
      ),
      ...deletion,
    },
    '탈퇴 접수 결과; 반환 직후 기존 로그인 토큰은 사용할 수 없습니다.',
  ),
  ReviewPolicy: object(
    {
      enabled: boolean('공개 공유 기능 활성 여부'),
      explicitConsentRequired: {
        ...boolean('공개 전 동의 필수', true),
        enum: [true],
      },
      imageConsentRequired: {
        ...boolean('사진을 포함하면 사진 동의 필수', true),
        enum: [true],
      },
      publicFields: array(text('외부에 노출되는 필드', 'title')),
      ageBands: array(ageBand),
    },
    '공개 후기 정책',
  ),
  ReviewPreview: object(
    {
      id: uuid('후기 UUID'),
      state: reviewState,
      version: integer('현재 버전', 1, 1),
      enabled: boolean('공개 공유 기능 활성 여부'),
      selectedImageCount: integer('선택된 사진 수', 0),
      publicPreview: object(publicText, '공개될 텍스트 미리보기'),
    },
    '작성자 전용 후기 미리보기',
  ),
  ActivityReview: object(
    {
      id: uuid('기존 후기 UUID'),
      state: choice('기존 활성 후기 상태', ['draft', 'published', 'hidden']),
      version: integer('수정 요청에 전달할 현재 버전', 1, 1),
      title: publicText.title,
      body: publicText.body,
      neighborhood: publicText.neighborhood,
      photoMediaIds: array(
        uuid('선택된 내 비공개 이미지 UUID; 원본 순서 유지'),
      ),
    },
    '작성자 전용 이어쓰기 정보; 공개 피드에 노출하지 않습니다.',
  ),
  ActivityReviewLookup: object(
    { review: nullable(ref('ActivityReview')) },
    '현재 활동의 내 활성 후기. 없거나 삭제·철회된 경우 review:null',
  ),
  PublicReview: object(
    {
      id: uuid('후기 UUID'),
      ...publicText,
      publishedAt: timestamp(),
      updatedAt: timestamp(),
      version: integer('현재 버전', 1, 1),
      helpfulCount: integer('도움돼요 수', 0),
      images: array(
        object(
          {
            id: uuid('공개 이미지 UUID'),
            url: text(
              '동일 서버 기준 상대 경로; 비공개 미디어 경로와 다릅니다.',
              `/api/v1/public/review-images/${exampleId}`,
            ),
          },
          '공개 이미지',
        ),
      ),
    },
    '개인 식별 정보가 제거된 공개 후기',
  ),
  PublicReviewPage: page('PublicReview'),
  MyReview: object(
    {
      id: uuid(),
      title: publicText.title,
      body: publicText.body,
      state: reviewState,
      version: integer('현재 버전', 1, 1),
      createdAt: timestamp(),
      updatedAt: timestamp(),
    },
    '내가 작성한 후기 요약',
  ),
  MyReviewPage: page('MyReview'),
  ReviewReport: object(
    { id: uuid('신고 UUID'), state: reportState },
    '신고 접수 상태',
  ),
  ModerationResult: object(
    {
      id: uuid('후기 UUID'),
      state: choice('처리 후 공개 상태', ['hidden', 'published']),
      version: integer('처리 후 버전', 2, 1),
    },
    '후기 운영 처리 결과',
  ),
  ReportResolution: object(
    {
      id: uuid('신고 UUID'),
      state: reportState,
      version: integer('처리 후 버전', 2, 1),
    },
    '신고 처리 결과',
  ),
  ModerationEvent: object(
    {
      id: uuid('운영 이력 UUID'),
      actorId: nullable(uuid('처리 관리자 UUID')),
      action: choice('운영 작업', [
        'hide',
        'restore',
        'resolve_report',
        'dismiss_report',
      ]),
      reason: text('처리 사유', '개인정보 노출 확인'),
      previousState: text('처리 전 상태', 'published'),
      newState: text('처리 후 상태', 'hidden'),
      createdAt: timestamp(),
    },
    '운영 감사 이력',
  ),
  ModerationEventPage: page('ModerationEvent'),
  AdminReport: object(
    {
      id: uuid('신고 UUID'),
      reviewId: uuid('후기 UUID'),
      reason: choice('신고 사유', [
        'spam',
        'privacy',
        'abuse',
        'unsafe',
        'other',
      ]),
      details: text('신고 상세', ''),
      state: reportState,
      version: integer('현재 버전', 1, 1),
      createdAt: timestamp(),
      resolutionNote: ns('관리자 처리 메모'),
      reviewState,
      title: publicText.title,
    },
    '관리자용 신고 상세',
  ),
  AdminReportPage: page('AdminReport'),
};

responseSchemas.PlaceLocation = object(
  {
    latitude: {
      type: 'number',
      description: '위도 (WGS84)',
      example: 37.5090436,
      minimum: -90,
      maximum: 90,
    },
    longitude: {
      type: 'number',
      description: '경도 (WGS84)',
      example: 126.9270673,
      minimum: -180,
      maximum: 180,
    },
    coordinateSystem: text('좌표계', 'WGS84'),
    pointType: text('대표점 유형; 입구 좌표로 단정하지 마세요.', '공원 대표점'),
    provider: text('좌표 제공자', 'OpenStreetMap / Nominatim'),
    sourceUrl: text(
      '좌표 원문 URL',
      'https://www.openstreetmap.org/way/285556173',
    ),
    checkedOn: date('좌표 확인일'),
    license: text('좌표 사용 조건', 'ODbL 1.0'),
    licenseUrl: text(
      '사용 조건 URL',
      'https://www.openstreetmap.org/copyright',
    ),
    attribution: text('지도 표시 시 출처', '© OpenStreetMap contributors'),
    entranceVerified: boolean('입구 위치 검증 여부'),
  },
  '좌표가 확인되지 않은 장소는 location 전체가 null입니다.',
);
responseSchemas.PlaceReservation = object(
  {
    policy: ns('예약 필요 여부; 미확인은 불필요를 뜻하지 않음'),
    notes: ns('예약 안내'),
    url: ns('예약 URL'),
    opens: ns('예약 오픈 규칙'),
  },
  '예약 정보',
);
responseSchemas.PlaceEligibility = object(
  Object.fromEntries(
    Object.entries({
      admissionRule: '시설 입장 연령 규칙',
      admissionBasis: '시설 입장 기준',
      programRule: '프로그램 연령 규칙',
      programBasis: '프로그램 기준',
      guardianCondition: '보호자 동반 조건',
      residencyCondition: '거주지 조건',
      membershipCondition: '회원 조건',
      sourceUrl: '자격 조건 원문 URL',
    }).map(([k, v]) => [k, ns(v)]),
  ),
  '시설 입장과 프로그램 참여 조건을 구분하세요.',
);
responseSchemas.PlaceVerification = object(
  {
    reviewRequired: boolean('추가 검토 필요', true),
    operatingStatus: ns('안내 확인 범위; 실시간 영업 배지로 사용 금지'),
    noticeReviewScope: ns('공지 검토 범위'),
    limitations: ns('미확인·제약 사항'),
    liveStatusVerified: boolean('실시간 운영 확인 여부'),
  },
  '조사 검증 수준',
);
responseSchemas.PlaceRecommendationPolicy = object(
  {
    automaticEligible: boolean('자동 추천 대상 여부'),
    reason: text('보류 사유 코드', 'ADMISSION_RULE_REVIEW_REQUIRED'),
    ageAssessment: ns('연령 추천 검토 결과'),
    timeAssessment: ns('시간 추천 검토 결과'),
    limitations: ns('연령·시간 조건의 한계'),
  },
  '장소 추천 허용 상태',
);
const optionalResearchArray = (description: string) => ({
  type: 'array' as const,
  nullable: true,
  description,
  items: { type: 'object' as const, additionalProperties: true },
  example: null,
});
responseSchemas.PlaceDetails = {
  type: 'object',
  description:
    '실제 조사 장소의 상세 필드. 필드가 없거나 null이면 미확인입니다. 기존 카탈로그에는 일부 필드가 없을 수 있습니다.',
  properties: {
    researchId: text('조사 원본 식별자', 'P001'),
    category: ns('분류'),
    subcategory: ns('세부 분류'),
    address: ns('주소'),
    addressSourceUrl: ns('주소 원문'),
    parentResearchId: ns('상위 그룹 식별자'),
    relationshipType: ns('시설 간 관계'),
    sameBuildingResearchIds: nullable(
      array(text('같은 건물 조사 식별자', 'DJ241204')),
    ),
    location: nullable(ref('PlaceLocation')),
    indoorOutdoor: ns('실내·실외 구분'),
    openingHours: ns('확인된 운영시간'),
    hoursScope: ns('운영시간 적용 범위'),
    hoursSourceUrl: ns('운영시간 출처'),
    closedDays: ns('확인된 휴관일'),
    closedDaysSourceUrl: ns('휴관일 출처'),
    fees: object(
      {
        description: ns('요금 안내; null은 무료를 의미하지 않음'),
        childKrw: nullable(integer('아동 요금 (원)', 0)),
        guardianKrw: nullable(integer('보호자 요금 (원)', 0)),
        scope: ns('요금 적용 범위'),
        sourceUrl: ns('요금 원문'),
        discounts: ns('할인 조건'),
      },
      '요금',
    ),
    reservation: ref('PlaceReservation'),
    eligibility: ref('PlaceEligibility'),
    sessions: optionalResearchArray(
      '회차 원문 목록 (days/times/slot_minutes 등; 항목별 구성이 다름)',
    ),
    officialDurationsByScope: optionalResearchArray(
      '공식 소요 시간 목록 (scope/minutes 등)',
    ),
    durationSourceUrl: ns('소요 시간 출처'),
    scheduledClosures: optionalResearchArray(
      '휴관 공지 목록 (start/end/reason/source_url 등)',
    ),
    familyVisitInfo: ns('가족 방문 안내'),
    familyInfoSourceUrl: ns('가족 안내 출처'),
    operatingConditions: ns('운영 조건'),
    officialUrl: ns('공식 안내 URL'),
    checkedOn: date('조사 기준일'),
    verification: ref('PlaceVerification'),
    recommendation: ref('PlaceRecommendationPolicy'),
  },
  additionalProperties: true,
};

/** Produce Swagger examples from the same schemas; never from real user data. */
export function schemaExample(
  schema: SchemaObject,
  schemas: Record<string, SchemaObject>,
  depth = 0,
): unknown {
  if (depth > 15) return null;
  if (schema.example !== undefined) return schema.example;
  if (schema.$ref)
    return schemaExample(
      schemas[schema.$ref.split('/').at(-1)!],
      schemas,
      depth + 1,
    );
  if (schema.allOf)
    return schemaExample(schema.allOf[0] as SchemaObject, schemas, depth + 1);
  if (schema.oneOf)
    return schemaExample(schema.oneOf[0] as SchemaObject, schemas, depth + 1);
  if (schema.enum) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.type === 'object')
    return Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([k, s]) => [
        k,
        schemaExample(s as SchemaObject, schemas, depth + 1),
      ]),
    );
  if (schema.type === 'array')
    return Array.from({ length: schema.minItems ?? 1 }, () =>
      schemaExample(schema.items as SchemaObject, schemas, depth + 1),
    );
  if (schema.type === 'boolean') return false;
  if (schema.type === 'integer' || schema.type === 'number')
    return schema.minimum ?? 1;
  if (schema.format === 'uuid') return exampleId;
  if (schema.format === 'date-time') return exampleTime;
  if (schema.format === 'date') return '2026-11-18';
  return '예시';
}
