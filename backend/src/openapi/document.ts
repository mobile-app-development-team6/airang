import type {
  OpenAPIObject,
  ParameterObject,
  RequestBodyObject,
  ResponseObject,
} from '@nestjs/swagger';
import {
  array,
  exampleId,
  ref,
  responseSchemas,
  schemaExample,
} from './schemas.js';
import type { SchemaObject } from './schemas.js';
import { describeParameter, describeRequests } from './requests.js';
import { operationContracts } from './operations.js';

export const apiIntroduction = `프런트엔드 연동용 API 명세입니다. 각 항목을 펼치면 설명, Parameters, Request body, Responses의 Example Value/Schema를 볼 수 있습니다.

### 시작 순서
1. GET /api/v1/auth/options에서 Google·메일·신규 가입 활성 여부와 현재 약관을 확인하세요. POST /auth/register 또는 /auth/login으로 AIRANG 토큰을 받습니다.
2. 우측 **Authorize**에 accessToken 값만 입력하세요. Bearer 접두사는 Swagger가 붙입니다. 토큰은 JWT가 아닌 opaque 문자열이며 유효 시간은 900초입니다.
3. GET /api/v1/families에서 familyId를 확인하거나 가족을 생성하세요. 아이를 등록한 뒤 추천·활동·동화 기능을 연결할 수 있습니다.
4. 파일은 multipart 업로드 후 반환된 미디어 id를 JSON 요청에 연결하세요. 바이너리 다운로드는 JSON으로 파싱하지 않습니다.

### 공통 규칙
- JSON 요청은 application/json입니다. required 표시만 필수이며 허용하지 않은 필드·잘못된 타입은 400입니다. optional은 생략 가능하다는 뜻이며 null 허용과 다릅니다.
- UUID 예시는 실제 리소스가 아닙니다. 조회·생성 응답의 ID로 바꾸세요. idempotencyKey는 클라이언트가 생성하며 같은 작업 재시도에만 재사용합니다.
- version이 있는 변경 요청에는 최신 응답의 값을 보내세요. 409이면 재조회 후 변경합니다.
- 목록의 nextCursor가 null이면 마지막 페이지입니다. UUID cursor와 불투명 cursor 형식이 API마다 다르므로 반환 값을 그대로 전달하세요.
- 시간 길이는 필드명의 Seconds/Minutes 단위를 따릅니다. 시각은 ISO 8601, 생년월일은 YYYY-MM-DD이며 일·주 집계는 Asia/Seoul 기준입니다.
- 오류는 {statusCode, code, message}입니다. message는 문자열 또는 검증 오류 배열입니다. 204는 본문이 없고 202는 접수·현재 처리 상태를 뜻합니다.
- AI 합성과 공개 후기 공유는 서버 설정에 따라 비활성화될 수 있습니다. 관련 요청은 503을 반환할 수 있으며 아래 이 서버의 설정과 각 API 설명을 확인하세요. 놀이 규칙 기반 추천·가족 기록·장소 조회는 AI 없이 동작합니다.
- 장소의 미확인 연령·시간·좌표는 null입니다. 현재 조사 장소는 자동 추천 검토 중이며 방문 전 원문·예약·운영 조건을 확인해야 합니다.

예시는 가상 데이터이며 실제 비밀번호·토큰·개인정보를 포함하지 않습니다. Try it out은 실제 서버에 요청을 보내므로 생성·수정·삭제 결과가 반영됩니다.`;

const tagDescriptions: Record<string, string> = {
  auth: '회원가입·로그인·토큰 갱신·로그아웃',
  users: '내 사용자 정보',
  families: '가족 생성·조회·초대·구성원 권한',
  'children-supplies': '가족 아이·준비물',
  content: '인증 없는 공개 콘텐츠 조회',
  profile: '내 프로필·설정·즐겨찾기',
  media: '가족 비공개 파일 업로드·다운로드',
  play: '규칙 기반 놀이 추천',
  activities: '가족 활동 기록',
  outings: '장소 조회·아이 기준 필터·나들이 기록',
  transit: '카카오 주소·장소 검색과 공식 도시철도 기준역 검색·조회',
  reports: '가족 홈·주간 통계',
  stories: '동화·문장·배역',
  voices: '음성 등록과 동의 철회 (AI 연결 필요)',
  'story-jobs': '비동기 동화 합성 (AI 연결 필요)',
  'story-playback': '읽기 진행·완료·문장 녹음',
  accounts: '회원 탈퇴·삭제 상태',
  community: '공개 후기 정책·미리보기',
  'review-sharing': '후기 초안·공개 동의',
  'public-reviews': '공개 후기 피드·이미지 (공유 활성화 필요)',
  'review-interactions': '도움돼요·내 후기 관리',
  'review-reports': '공개 후기 신고',
  'review-moderation': '관리자 전용 신고·숨김·감사 이력',
  health: '기본 서버 상태',
};
const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
export function documentApi(
  document: OpenAPIObject,
  features: { aiMode: string; publicSharing: boolean },
): OpenAPIObject {
  const schemas = {
    ...document.components?.schemas,
    ...responseSchemas,
  } as Record<string, SchemaObject>;
  describeRequests(schemas);
  document.components ??= {};
  document.components.schemas = schemas;
  document.info.description = `${apiIntroduction}\n\n**이 서버의 설정:** AI 모드 \`${features.aiMode}\`, 공개 후기 공유 ${features.publicSharing ? '활성화' : '비활성화'}.`;
  document.tags = Object.entries(tagDescriptions).map(
    ([name, description]) => ({ name, description }),
  );
  if (document.components.securitySchemes?.bearer)
    Object.assign(document.components.securitySchemes.bearer, {
      description:
        '로그인 응답의 accessToken만 입력합니다. opaque 토큰이며 JWT가 아닙니다.',
    });
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of methods) {
      const operation = item[method];
      if (!operation) continue;
      const contract = operationContracts[operation.operationId ?? ''];
      if (!contract)
        throw new Error(
          `Missing OpenAPI contract for ${method.toUpperCase()} ${path}`,
        );
      const [summary, description, response, errors] = contract;
      operation.summary = summary;
      const authenticated =
        operation.security?.some((s) => 'bearer' in s) ?? false;
      operation.description = `${description}\n\n**인증:** ${authenticated ? 'Bearer accessToken 필요' : path.includes('/account-deletions/') ? 'X-Deletion-Receipt 필요 (Bearer 불필요)' : '로그인 불필요'}`;
      for (const parameter of operation.parameters ?? [])
        if (!('$ref' in parameter)) {
          describeParameter(parameter as ParameterObject);
          if (
            (operation.operationId === 'TransitController_search' ||
              operation.operationId === 'TransitController_origins') &&
            parameter.name === 'limit'
          ) {
            Object.assign(parameter.schema!, {
              maximum: 50,
              description: '검색 결과 수 (1~50), 기본 20',
            });
            parameter.description = '검색 결과 수 (1~50), 기본 20';
          }
        }
      if (operation.requestBody && !('$ref' in operation.requestBody))
        describeBody(operation.requestBody, schemas);
      const status = Object.keys(operation.responses).find((code) =>
        /^(?:2\d\d|302)$/.test(code),
      );
      if (!status)
        throw new Error(`Missing success status for ${operation.operationId}`);
      const success: ResponseObject = {
        description:
          status === '204'
            ? '성공. 응답 본문 없음 (JSON 파싱하지 마세요).'
            : status === '202'
              ? '접수 완료. 응답 상태를 확인하고 조회 API로 후속 처리 상태를 확인하세요.'
              : '성공. 아래 Example Value는 가상 데이터이며 Schema에서 필드·타입·null 허용을 확인할 수 있습니다.',
      };
      if (response === 'redirect') {
        success.description =
          '사전 등록된 HTTPS 앱 복귀 URL로 302 이동. JSON 본문 없음';
        success.headers = {
          Location: {
            schema: { type: 'string' },
            description: 'state와 code 또는 error만 포함하는 고정 앱 복귀 URL',
          },
          'Cache-Control': {
            schema: { type: 'string' },
            description: 'no-store',
          },
        };
      } else if (status !== '204') {
        if (!response)
          throw new Error(
            `Missing response schema for ${operation.operationId}`,
          );
        if (response === 'binary' || response === 'image') {
          success.content = Object.fromEntries(
            (response === 'image'
              ? ['image/webp']
              : ['image/webp', 'audio/wav']
            ).map((type) => [
              type,
              {
                schema: {
                  type: 'string',
                  format: 'binary',
                  description: '파일 바이트 (JSON 아님)',
                },
              },
            ]),
          );
          success.headers = {
            'Cache-Control': {
              schema: { type: 'string' },
              description: '캐시 저장 금지 (private, no-store 또는 no-store)',
            },
            'X-Content-Type-Options': {
              schema: { type: 'string', enum: ['nosniff'] },
              description: 'MIME 타입 추측 금지',
            },
          };
        } else {
          const schema = response.endsWith('[]')
            ? array(ref(response.slice(0, -2)))
            : ref(response);
          success.content = {
            'application/json': {
              schema,
              example: responseExample(response, schema, schemas),
            },
          };
        }
      }
      operation.responses = { [status]: success };
      const common: Record<number, string> = path.endsWith('/health')
        ? {}
        : {
            400: 'INVALID_REQUEST 등: 필수 입력 누락·잘못된 타입·허용하지 않은 필드·요청 조건 위반',
          };
      if (authenticated)
        common[401] =
          'AUTH_REQUIRED: Bearer 토큰 누락. INVALID_TOKEN: 형식이 다르거나 만료·폐기·교체된 토큰 (갱신 후에도 같으면 다시 로그인). INVALID_CREDENTIALS는 비밀번호를 확인하는 요청에서만 사용';
      if (path.includes('{') || path.endsWith('/favorites'))
        common[404] =
          '리소스가 없거나 현재 사용자에게 공개되지 않았습니다. 가족 접근 권한이 없는 경우에도 404입니다.';
      Object.assign(common, errors);
      common[500] =
        '서버 내부 오류. 응답에는 비공개 내부 상세가 포함되지 않습니다.';
      for (const [code, detail] of Object.entries(common))
        operation.responses[code] = {
          description: detail,
          content: {
            'application/json': {
              schema: ref('ApiError'),
              examples: errorExamples(Number(code), detail),
            },
          },
        };
      // A person's browser reads this refusal, so it is a page, not JSON.
      if (operation.operationId === 'GoogleBrowserController_callback')
        operation.responses[401] = {
          description: common[401]!,
          content: {
            'text/html': {
              schema: {
                type: 'string',
                description:
                  '고정 문구의 안내 페이지 (요청 값·코드·계정 정보 없음)',
              },
            },
          },
        };
    }
  }
  return document;
}
function describeBody(
  body: RequestBodyObject,
  schemas: Record<string, SchemaObject>,
) {
  body.required = true;
  body.description =
    'required 필드와 아래 예시를 확인하세요. 예시 UUID는 실제 응답 ID로 교체하세요.';
  for (const [type, media] of Object.entries(body.content)) {
    const schema = media.schema as SchemaObject;
    if (type === 'multipart/form-data') {
      Object.assign(schema.properties!.file, {
        description:
          '업로드할 실제 파일을 선택하세요. 이미지 최대 10 MiB, 음성 WAV 최대 12 MiB.',
        type: 'string',
        format: 'binary',
      });
      Object.assign(schema.properties!.purpose, {
        description:
          'image: 활동 사진, voice: 음성 등록 샘플, recording: 문장 녹음',
        example: 'image',
      });
      Object.assign(schema.properties!.idempotencyKey, {
        description: '같은 업로드 재시도에 재사용할 클라이언트 UUID',
        example: exampleId,
      });
      schema.additionalProperties = false;
    } else media.example = schemaExample(schema, schemas);
  }
}
function responseExample(
  name: string,
  schema: SchemaObject,
  schemas: Record<string, SchemaObject>,
) {
  const example = schemaExample(schema, schemas);
  if (example && typeof example === 'object' && !Array.isArray(example)) {
    const value = example as Record<string, unknown>;
    if ('nextCursor' in value) value.nextCursor = null;
    if ('errorCode' in value) value.errorCode = null;
    if (name === 'PlaceRecommendations')
      Object.assign(value, {
        items: [],
        catalogAvailable: true,
        recommendationReviewRequired: true,
        emptyReason: 'PLACE_RECOMMENDATION_REVIEW_REQUIRED',
      });
    if (name === 'StoryCasting')
      Object.assign(value, { version: 0, updatedAt: null, assignments: [] });
    if (name === 'ReadingSession')
      Object.assign(value, { activityId: null, completedAt: null });
    if (name === 'AccountDeletion' || name === 'AccountDeletionReceipt')
      value.completedAt = null;
    if (name === 'StoryJob') {
      value.expiresAt = null;
      for (const sentence of value.sentences as Record<string, unknown>[])
        Object.assign(sentence, {
          audioUrl: null,
          expiresAt: null,
          errorCode: null,
        });
    }
  }
  return example;
}
function errorExamples(statusCode: number, description: string) {
  const names: Record<number, string> = {
    400: 'INVALID_REQUEST',
    401: 'AUTH_REQUIRED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    409: 'CONFLICT',
    413: 'PAYLOAD_TOO_LARGE',
    429: 'RATE_LIMITED',
    500: 'INTERNAL_ERROR',
  };
  const code =
    description.match(/\b[A-Z][A-Z_]{2,}\b/)?.[0] ??
    names[statusCode] ??
    'INTERNAL_ERROR';
  const result: Record<string, { summary: string; value: unknown }> = {
    error: {
      summary: '업무·권한 오류 예시',
      value: {
        statusCode,
        code,
        message: statusCode >= 500 ? 'Internal server error' : 'Request failed',
      },
    },
  };
  if (statusCode === 400)
    result.validation = {
      summary: '필드 검증 오류 예시',
      value: {
        statusCode,
        code: 'INVALID_REQUEST',
        message: ['property unexpectedField should not exist'],
      },
    };
  return result;
}
