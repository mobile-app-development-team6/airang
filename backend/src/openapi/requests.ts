import type { ParameterObject } from '@nestjs/swagger';
import { exampleId, exampleTime, schemaExample } from './schemas.js';
import type { SchemaObject } from './schemas.js';

const fields: Record<string, readonly [string, unknown?]> = {
  purpose: [
    'Google 브라우저 인증 목적: login은 로그인, link/delete는 같은 Bearer 세션 재인증',
    'login',
  ],
  appState: [
    '앱이 생성한 43자 BASE64URL 무작위 값; 서버 OAuth state와 별개',
    'A'.repeat(43),
  ],
  codeChallenge: ['BASE64URL(SHA256(codeVerifier)), 패딩 없음', 'B'.repeat(43)],
  codeChallengeMethod: ['PKCE 방식; S256만 허용', 'S256'],
  codeVerifier: [
    '시작 시 앱이 만든 PKCE 원문 43~128자; 로그·URL에 남기지 않음',
    'C'.repeat(43),
  ],
  code: [
    '앱 복귀로 받은 AIRANG 43자 단회 코드; Google authorization code가 아님',
    'D'.repeat(43),
  ],
  googleReauthToken: [
    '브라우저 link/delete 교환에서 받은 동일 세션·목적의 단회 증명',
    'E'.repeat(43),
  ],
  idToken: [
    'Google에서 발급한 실제 ID token (비밀 값); AIRANG 토큰과 다릅니다.',
    'google-id-token-example',
  ],
  challengeId: ['Google nonce 발급 응답의 id UUID', exampleId],
  consents: [
    'auth/options에서 받은 현재 문서별 동의. 필수 문서는 true, 선택 문서는 실제 선택을 보냅니다.',
  ],
  policyId: ['약관 식별자 (현재 서버 문서 목록 참고)', 'terms'],
  accepted: ['해당 버전의 문서에 대한 실제 동의 여부', true],
  email: ['로그인 이메일 (앞뒤 공백 제거·소문자 저장)', 'parent@example.com'],
  password: [
    '비밀번호 (8~128자); 예시는 실제 계정이 아닙니다.',
    'Example-only-password-123!',
  ],
  displayName: ['표시 이름 (1~80자)', '보호자'],
  name: ['이름 (1~80자)', '우리 가족'],
  nickname: ['아이 별명 (1~40자)', '별이'],
  birthDate: ['생년월일 (1900-01-01부터 한국 시간 오늘까지)', '2022-03-15'],
  idempotencyKey: [
    '클라이언트가 생성한 UUID. 동일한 작업 재전송에는 같은 키, 새 작업에는 새 키를 사용하세요.',
    exampleId,
  ],
  token: ['초대 생성 응답으로 받은 43자 비밀 토큰', 'A'.repeat(43)],
  accessToken: [
    'Authorize에 넣을 15분 유효 opaque Bearer 토큰 (JWT 아님)',
    'A'.repeat(43),
  ],
  refreshToken: [
    '갱신용 43자 비밀 토큰. 갱신 응답의 새 값으로 교체하세요.',
    'R'.repeat(43),
  ],
  expiresIn: ['accessToken 유효 기간 (초)', 900],
  user: ['로그인한 사용자'],
  id: ['리소스 UUID', exampleId],
  role: ['가족 권한: owner(관리), member(일반)', 'member'],
  addressAs: ['가족 안에서 사용할 호칭 (최대 20자). 빈 문자열은 해제', '엄마'],
  available: ['준비물 사용 가능 여부', true],
  notificationsEnabled: ['알림 수신 선호값 (푸시 전달 기능과 별개)', true],
  weeklyReportEnabled: [
    '주간 리포트 수신 선호값 (정기 발송 기능과 별개)',
    true,
  ],
  locale: ['언어 선호값: ko 또는 en (UI 번역 완료를 뜻하지 않음)', 'ko'],
  childId: ['같은 가족에 등록된 아이 UUID', exampleId],
  additionalChildIds: [
    '함께하는 다른 아이들의 UUID 목록. childId와 중복 없이 전달합니다.',
    [],
  ],
  contentId: ['연결할 공개 콘텐츠 UUID; title과 동시 입력 불가', exampleId],
  kind: ['활동 종류: play/outing/story/memory', 'outing'],
  title: ['제목 (1~120자)', '공원 나들이'],
  durationSeconds: ['활동 시간 (1~86400초)', 1800],
  reaction: ['아이 반응', '즐거워요'],
  memo: ['선택 메모 (최대 200자, 생략 시 빈 문자열)', '즐겁게 산책했어요.'],
  neighborhood: [
    '지역명 (최대 80자); 공개 후기는 구·동·읍·면·군 단위만 허용',
    '동작구',
  ],
  happenedAt: [
    '활동 시각. 오프셋이 있는 ISO 8601 date-time(예: 2026-11-22T09:30:00+09:00 또는 ...Z, 1900~2099년)만 받습니다. 생략 시 서버 현재 시각, 미래는 최대 5분 허용',
    exampleTime,
  ],
  photoMediaIds: [
    '업로드 완료된 같은 가족의 이미지 UUID 배열 (최대 5개, 중복 불가). []는 사진 없음',
    [],
  ],
  minutes: ['놀이 가능 시간 (1~240분)', 30],
  mood: ['아이 기분; 생략 시 보통', '보통'],
  space: ['활동 공간; 생략 시 실내', '실내'],
  materials: [
    '준비물 이름 최대 50개 (각 80자). 생략하면 가족 준비물 사용, []는 준비물 없음',
    ['색종이'],
  ],
  variation: ['추천 변형 번호 (0~10000), 기본 0', 0],
  version: [
    '가장 최근 조회 응답의 version을 전달하세요. 충돌 시 다시 조회합니다.',
    1,
  ],
  assignments: ['동화의 모든 역할을 중복 없이 한 번씩 배정'],
  roleId: [
    '동화 roles에서 받은 역할 식별자 (1~64자 영문·숫자·_·-)',
    'narrator',
  ],
  memberId: ['같은 가족 구성원의 userId', exampleId],
  sampleMediaId: ['본인이 purpose=voice로 업로드한 WAV 미디어 UUID', exampleId],
  consent: ['명시적 동의. 반드시 true', true],
  shareWithFamily: ['가족 동화에 사용하는 데 동의. 반드시 true', true],
  imageConsent: [
    '선택 사진 속 식별 가능한 사람의 공개 동의. 사진이 있으면 true 필수',
    false,
  ],
  position: ['0부터 시작하는 문장 위치 (0~499), 이전 위치보다 감소 불가', 0],
  elapsedSeconds: ['누적 읽기 시간 (0~86400초), 이전 값보다 감소 불가', 30],
  sentenceId: ['동화 sentences에서 받은 문장 식별자 (1~64자)', 's1'],
  mediaId: ['본인이 purpose=recording으로 업로드한 WAV UUID', exampleId],
  confirm: ['탈퇴 확인. 반드시 true', true],
  activityId: ['본인이 작성한 outing 활동 UUID', exampleId],
  body: [
    '공개 후기 본문 (1~1000자); 개인정보·링크·정확한 나이 금지',
    '산책하며 즐거운 시간을 보냈어요.',
  ],
  reason: ['신고 분류 또는 관리자 처리 사유'],
  details: ['신고 상세 (최대 500자); 선택 입력', '개인정보가 노출되어 있어요.'],
  action: ['운영 작업: hide(숨김), restore(복구)', 'hide'],
  state: ['처리할 상태', 'resolved'],
  note: ['신고 처리 메모 (1~500자)', '확인 후 처리했습니다.'],
};
const integers = new Set([
  'expiresIn',
  'minutes',
  'variation',
  'durationSeconds',
  'version',
  'position',
  'elapsedSeconds',
]);
export function describeRequests(schemas: Record<string, SchemaObject>) {
  for (const [name, schema] of Object.entries(schemas)) {
    if (
      !name.endsWith('Dto') &&
      !['UserResponse', 'TokenResponse'].includes(name)
    )
      continue;
    schema.description = name.endsWith('Dto')
      ? `${name}: required 표시 필드가 필수입니다. 생략과 null은 다르며 요청에 정의되지 않은 필드는 허용하지 않습니다.`
      : name === 'TokenResponse'
        ? '로그인 결과. accessToken/refreshToken은 실제 비밀이 아닌 형식 예시입니다.'
        : '사용자 기본 정보';
    if (name.endsWith('Dto')) schema.additionalProperties = false;
    for (const [key, value] of Object.entries(schema.properties ?? {})) {
      const property = value as SchemaObject;
      const info = fields[key];
      if (!info)
        throw new Error(`Missing Swagger field documentation: ${name}.${key}`);
      if (!property.$ref) {
        property.description = info[0];
        if (info[1] !== undefined)
          property.example = property.enum?.[0] ?? info[1];
        if (integers.has(key)) property.type = 'integer';
        if (key === 'photoMediaIds') {
          property.items = { type: 'string', format: 'uuid' };
          property.maxItems = 5;
          property.uniqueItems = true;
          property.default = [];
        }
        if (key === 'materials') {
          property.items = { type: 'string', maxLength: 80 };
          property.maxItems = 50;
        }
        if (key === 'assignments') {
          property.minItems = 1;
          property.maxItems = 50;
        }
        if (key === 'memo' && !name.startsWith('Update')) property.default = '';
        if (key === 'version')
          property.maximum =
            name === 'UpdateCastingDto' ? 2147483646 : 2147483647;
        if (key === 'variation') {
          property.minimum = 0;
          property.maximum = 10000;
        }
        if (key === 'email') {
          property.format = 'email';
          property.maxLength = 254;
        }
        if (key === 'password') property.format = 'password';
        if (key === 'token' || key === 'refreshToken') {
          property.minLength = 43;
          property.maxLength = 43;
          property.pattern = '^[A-Za-z0-9_-]{43}$';
        }
      }
    }
    if (name === 'CreateSupplyDto' || name === 'UpdateSupplyDto')
      (schema.properties!.name as SchemaObject).example = '색종이';
    if (name === 'UpdateCastingDto')
      (schema.properties!.version as SchemaObject).example = 0;
    if (name === 'PolicyConsentDto') {
      Object.assign(schema.properties!.version, {
        type: 'string',
        description: '서버가 게시한 문서 버전 문자열',
        example: '2026-11-19',
      });
      delete (schema.properties!.version as SchemaObject).maximum;
    }
    if (name === 'ModerationDto')
      (schema.properties!.reason as SchemaObject).example =
        '개인정보 노출 확인';
    // A complete request must satisfy cross-field rules as well as primitive types.
    const example = schemaExample(schema, schemas) as Record<string, unknown>;
    if (name === 'DeleteAccountDto') {
      delete example.idToken;
      delete example.challengeId;
      delete example.googleReauthToken;
    }
    if (name === 'GoogleLinkDto') {
      delete example.idToken;
      delete example.challengeId;
    }
    if (name === 'CreateActivityDto' || name === 'CreateOutingDto')
      delete example.contentId;
    if (name === 'CreateActivityDto') example.kind = 'outing';
    if (name === 'RegisterVoiceDto') example.shareWithFamily = true;
    schema.example = example;
  }
}

const queryFields: Record<string, SchemaObject> = {
  query: {
    type: 'string',
    minLength: 2,
    maxLength: 80,
    example: '흑석',
    description: '출발 위치 검색어 (2~80자)',
  },
  originStationId: {
    type: 'string',
    pattern: '^krrail:[0-9a-f]{24}$',
    example: 'krrail:20c8c8884578bb97a67509a6',
    description:
      '역 출발 대중교통 조회용 ID. maxTravelMinutes와 함께 보내고 출발 좌표는 생략',
  },
  originLatitude: {
    type: 'number',
    minimum: -90,
    maximum: 90,
    example: 37.8813,
    description:
      '선택한 출발 위치의 WGS84 위도. 경도·이동수단·이동시간과 함께 전달',
  },
  originLongitude: {
    type: 'number',
    minimum: -180,
    maximum: 180,
    example: 127.7298,
    description:
      '선택한 출발 위치의 WGS84 경도. 위도·이동수단·이동시간과 함께 전달',
  },
  travelMode: {
    type: 'string',
    enum: ['transit', 'car', 'walk'],
    example: 'transit',
    description:
      '출발 좌표로 조회할 이동수단. transit은 대중교통, car는 자동차, walk는 도보',
  },
  maxTravelMinutes: {
    type: 'integer',
    enum: [30, 60, 90],
    example: 30,
    description:
      '선택한 이동수단의 시간 상한(분). 출발 좌표와 이동수단 또는 대중교통용 originStationId와 함께 전달',
  },
  district: {
    type: 'string',
    maxLength: 80,
    example: '동작구',
    description:
      '주소에서 확인된 구/군 정확 일치 필터. /places/areas 응답의 district를 사용하며 전체는 생략',
  },
  limit: {
    type: 'integer',
    minimum: 1,
    maximum: 100,
    default: 20,
    example: 20,
    description: '페이지 크기 (1~100), 기본 20',
  },
  ageMonths: {
    type: 'integer',
    minimum: 0,
    maximum: 216,
    example: 48,
    description:
      '월령 (0~216개월); 장소 추천 API는 이 값 대신 childId로 서버 계산',
  },
  maxDurationMinutes: {
    type: 'integer',
    minimum: 1,
    maximum: 240,
    example: 60,
    description:
      '장소 최대 체류시간 (분). 이동시간과 별개이며 체류시간이 미확인인 장소는 제외됩니다.',
  },
  neighborhood: {
    type: 'string',
    maxLength: 80,
    example: '동작구',
    description: '지역명 정확 일치 필터; 전체 조회 시 생략하세요.',
  },
  additionalChildIds: {
    type: 'string',
    description: '함께 참여할 다른 아이의 UUID (여러 명은 쉼표로 구분)',
  },
  childId: {
    type: 'string',
    format: 'uuid',
    example: exampleId,
    description: '가족의 아이 UUID',
  },
  version: {
    type: 'integer',
    minimum: 1,
    example: 1,
    description: '가장 최근 조회 응답의 version (삭제 충돌 방지)',
  },
  from: {
    type: 'string',
    format: 'date-time',
    example: '2026-11-01T00:00:00+09:00',
    description: '활동 발생 시각 시작 (포함). 오프셋이 있는 date-time만 허용',
  },
  to: {
    type: 'string',
    format: 'date-time',
    example: '2026-12-01T00:00:00+09:00',
    description:
      '활동 발생 시각 끝 (미포함); from보다 뒤여야 함. 오프셋이 있는 date-time만 허용',
  },
  weekOf: {
    type: 'string',
    format: 'date',
    example: '2026-11-18',
    description:
      '조회할 주에 포함된 날짜 (YYYY-MM-DD). 생략 시 한국 시간 이번 주',
  },
};
export function describeParameter(parameter: ParameterObject) {
  if (parameter.in === 'path') {
    if (parameter.name === 'stationId') {
      parameter.description = '역 검색에서 받은 공급자 역 ID';
      parameter.schema = {
        type: 'string',
        pattern: '^krrail:[0-9a-f]{24}$',
        example: 'krrail:20c8c8884578bb97a67509a6',
      };
      return;
    }
    parameter.description =
      parameter.name === 'kind'
        ? '콘텐츠 경로 종류: plays/stories/places (복수형)'
        : `${parameter.name}: 경로에 넣을 UUID`;
    parameter.schema =
      parameter.name === 'kind'
        ? {
            type: 'string',
            enum: ['plays', 'stories', 'places'],
            example: 'plays',
          }
        : { type: 'string', format: 'uuid', example: exampleId };
  } else if (parameter.in === 'header') {
    parameter.description =
      '회원 탈퇴 응답으로 받은 43자 비밀 영수증 (로그인 토큰 아님)';
    parameter.schema = {
      type: 'string',
      minLength: 43,
      maxLength: 43,
      example: 'D'.repeat(43),
    };
  } else {
    let schema = parameter.schema as SchemaObject;
    if (parameter.name === 'cursor') {
      const isUuid = schema.format === 'uuid';
      schema = isUuid
        ? {
            type: 'string',
            format: 'uuid',
            description: '이전 응답의 nextCursor UUID; 첫 페이지는 생략',
            example: exampleId,
          }
        : {
            type: 'string',
            maxLength: 256,
            description:
              '이전 응답의 불투명 nextCursor를 수정 없이 전달. 첫 페이지는 생략',
            example: Buffer.from(
              JSON.stringify({ time: exampleTime, id: exampleId }),
            ).toString('base64url'),
          };
    } else if (queryFields[parameter.name])
      schema = { ...schema, ...queryFields[parameter.name] };
    else
      schema = {
        ...schema,
        description:
          parameter.description ??
          schema.description ??
          (parameter.name === 'ageBand'
            ? '공개용 만 나이 구간 (세)'
            : parameter.name === 'kind'
              ? '콘텐츠 또는 활동 종류 (허용 값 참고)'
              : '신고 처리 상태 필터'),
        example: schema.enum?.[0],
      };
    parameter.schema = schema;
    parameter.description = schema.description;
  }
}
