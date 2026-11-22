# 나들이 출발 위치와 이동수단별 시간 조회

## 백엔드팀 인수인계 · 2026-11-23

이번 변경은 Android와 백엔드 양쪽에 구현했습니다. 앱에서는 이동수단(대중교통·자동차·도보)과 시간(30·60·90분)을 먼저 선택하고, 장소명이나 주소를 검색해 출발지를 확정합니다. 앱의 나들이 조건에서 목적지 구·동 선택을 제거했습니다. 후기의 동네 장소 보기와 이전 버전 앱의 역 조회는 계속 같은 API를 사용합니다.

| Bearer 인증 GET | 요청 및 결과 |
| --- | --- |
| `/api/v1/transit/origins` | `query` 2~80자, `limit` 기본 20·최대 50. 주소와 장소 키워드를 함께 찾아 `{items:[{id,name,address,latitude,longitude}]}`로 반환합니다. 결과가 없으면 빈 배열입니다. |
| `/api/v1/places` | 선택한 항목의 `originLatitude`, `originLongitude`(WGS84), `travelMode`(`transit`, `car`, `walk`), `maxTravelMinutes`(30, 60, 90)를 함께 보냅니다. |
| `/api/v1/families/{familyId}/place-recommendations` | 같은 이동 조건에 `childId`를 추가합니다. 기존 가족 접근 권한과 추천 검토 조건을 적용합니다. |

주소와 장소는 카카오맵 주소 검색과 키워드 검색을 각각 1회 호출해 합칩니다. 각 검색의 첫 페이지를 사용하므로 반환 개수는 `limit`보다 작을 수 있습니다. 선택 ID는 목록에서 항목을 구분하는 용도입니다. 주소·장소 출발 요청에는 좌표를 보내고, 예전 역 출발 요청에는 기존 `originStationId`를 보냅니다. 신규 검색은 지하철이 없는 지역에서도 가능하고, 도착지 후보는 AIRANG에 등록된 장소입니다. 저장소의 기본 목적지 조사 자료는 서울 동작구 53곳이어서 다른 지역에서 출발하면 결과가 비어 있을 수 있습니다.

| 이동수단 | 서버가 사용하는 경로 | 판정에 사용하는 시간 |
| --- | --- | --- |
| 대중교통 | 카카오맵 `/v2/routing/publictraffic` | 반환된 버스·지하철·복합 경로 중 도보를 포함한 최소 `properties.totalTime` |
| 자동차 | 카카오모빌리티 `/v1/directions` · `priority=TIME` | 선택 경로의 `summary.duration` |
| 도보 | 카카오맵 `/v2/routing/walk` | 도보 경로의 `route.properties.totalTime` |

공급자가 반환한 **초 단위** 시간으로 경계값을 판정합니다. 30분 조건은 1,800초까지 포함합니다. 화면의 `estimatedTravelMinutes`는 분 단위 올림입니다. 주소 검색어·좌표·경로 결과를 위한 DB 변경은 없습니다. Android는 새 출발 위치와 좌표를 가족 작업 화면의 메모리에만 둡니다.

### 배포 후 확인

1. Render의 기존 서버 전용 `KAKAO_REST_API_KEY`를 쓰는 앱에서 카카오맵 주소·장소 검색, 대중교통·도보 경로, 카카오모빌리티 자동차 길찾기 이용 권한과 쿼터를 확인합니다. 이번 변경에는 운영 환경 설정과 배포가 포함되지 않습니다. [카카오맵 REST API](https://developers.kakao.com/docs/ko/kakaomap/rest-api) · [카카오모빌리티 자동차 길찾기](https://developers.kakaomobility.com/guide/navi-api/directions.html)
2. 배포 Swagger에서 로그인 후 `GET /api/v1/transit/origins?query=평창군청`과 도로명 주소 하나를 조회해 좌표를 확인합니다. 실제 경로 확인에는 등록된 나들이 장소 근처의 출발지도 사용합니다.
3. 반환된 출발 좌표로 일반 목록과 가족 추천에서 세 수단을 각각 조회합니다. 경로 없음은 정상 빈 결과, 외부 호출 실패나 한도 소진은 503입니다. 다음 페이지에는 동일한 출발 좌표·수단·시간과 응답의 cursor를 보냅니다. 기존 역 ID로도 대중교통 조회가 가능합니다.

## 기존 앱의 역 선택 API

Bearer 인증이 필요합니다.

```http
GET /api/v1/transit/stations?query=흑석&limit=20
GET /api/v1/transit/stations/krrail:20c8c8884578bb97a67509a6
```

검색어는 NFC 정규화·앞뒤 공백 제거 후 2~80자, limit은 기본 20·최대 50입니다. 검색 비교 시 내부 공백과 끝의 `역`도 제거하고 별칭을 함께 검색하며, 정확 일치·괄호 앞 이름 일치·접두사·부분 일치 순으로 정렬합니다. 서버에 포함된 국가철도공단 전국 도시철도 역 목록을 사용하므로 **API 키·고정 IP·외부 호출이 필요 없습니다.** 아래는 포함된 흑석역의 실제 응답입니다.

```json
{
  "items": [{
    "id": "krrail:20c8c8884578bb97a67509a6",
    "name": "흑석(중앙대입구)",
    "line": "서울 도시철도 9호선",
    "longitude": 126.963611,
    "latitude": 37.508889
  }]
}
```

상세 GET은 항목 하나를 반환합니다. 같은 이름·환승 노선은 별도 ID이므로 **역명과 노선을 표시하고 선택한 id를 저장**합니다. 서버 재시작·다른 기기에서도 ID로 포함된 목록을 조회해 좌표를 복구합니다. ID는 원본 노선번호·역번호·노선명으로 생성하며 역명·좌표·행 순서에는 의존하지 않습니다. 앱은 ID를 불투명 문자열로 취급하고 생성하지 않습니다. 이전 PR 구현의 `odsay:` ID는 더 이상 유효하지 않아 실제 역을 다시 선택해야 합니다. 두 API는 `Cache-Control: private, no-store`, 분당 30회 제한입니다.

목록은 `전체_도시철도역사정보_20260630` 원본 1,099행에서 같은 식별자의 중복·별칭 2행을 합친 **1,097개 노선별 역 항목**입니다. 물리적 환승역 수가 아닙니다. 원본 행마다 기준일이 다르고 최신 개통·폐역·역명 변경을 실시간 반영하지 않습니다. 원본 위경도는 역 대표점이며 출입구를 보장하지 않습니다. 출처·이용 조건·갱신 절차는 [역 데이터 안내](../data/transit/README.md)를 참고하세요.

## 기존 앱의 역 기반 이동시간 필터

```http
GET /api/v1/places?originStationId=krrail:20c8c8884578bb97a67509a6&maxTravelMinutes=30&limit=20
GET /api/v1/families/{familyId}/place-recommendations?childId={childId}&originStationId=krrail:20c8c8884578bb97a67509a6&maxTravelMinutes=60&maxDurationMinutes=90
```

| 필드 | 의미 |
| --- | --- |
| originStationId | 역 검색의 id. `krrail:` + 24자리 소문자 16진수 |
| maxTravelMinutes | **30·60·90** 중 하나. 도보 포함 대중교통 이동시간 |
| maxDurationMinutes | 기존 **장소 체류시간**. 기존 검증·추천 보류 제외 조건 유지 |
| district/neighborhood/ageMonths | 기존 장소 목록 필터 유지 |
| childId | 가족 추천 필수. 월령은 서버 계산, ageMonths 입력은 계속 거부 |
| limit/cursor | 기존 UUID 오름차순 페이지 계약 유지 |

originStationId와 maxTravelMinutes는 **둘 다 생략하거나 둘 다 전달**합니다. 한 개만 전달하거나 잘못된 시간·역 ID 형식은 400입니다. 가족 추천은 가족·아이 권한을 확인한 뒤 외부 경로를 조회합니다.

1. 기존 게시·구동·월령·체류시간·추천 검토 조건으로 후보를 조회합니다.
2. 역 WGS84 좌표와 후보의 `details.location`을 사용합니다. 장소 대표점을 검증된 입구로 단정하지 않습니다.
3. 카카오맵 `GET https://dapi.kakao.com/v2/routing/publictraffic`에 `start_x/start_y/end_x/end_y`, `input_coord=WGS84`, `output_coord=WGS84`를 보냅니다. 서버의 REST API 키를 `Authorization: KakaoAK ...` 헤더에만 전달합니다. 키를 URL이나 앱에 넣지 않습니다.
4. 반환된 `routes[].properties.type`이 **BUS·SUBWAY·BUS_AND_SUBWAY**인 경로의 `properties.totalTime(초)` 최소값으로 판정합니다. 도보 구간이 포함된 경로의 총시간이므로 도보를 빼거나 다시 더하지 않습니다. 공급자가 반환한 경로 집합의 최소값이며 모든 가능한 경로를 완전 탐색한다는 뜻은 아닙니다.
5. `minimumSeconds <= maxTravelMinutes * 60`인 장소만 남깁니다. **1800초는 30분 포함, 1801초는 제외**입니다. 60·90분도 같은 규칙입니다.
6. 탈락한 후보 뒤의 카탈로그 청크도 계속 검사하여 요청한 페이지와 다음 적격 항목 존재 여부를 계산합니다. 카탈로그 페이지를 먼저 잘라 놓고 그 안에서만 필터하지 않습니다.

좌표 미확인·잘못된 좌표·다른 좌표계·경로 없음은 시간 필터 결과에서 제외합니다. 직선거리/속도 추정이나 0분으로 대체하지 않습니다. 공급자 오류·제한·타임아웃은 빈 목록·부분 결과로 바꾸지 않고 503을 반환합니다.

`NO_RESULTS`, `STARTNODES_NULL`, `ENDNODES_NULL`, `EQUAL_POINTS`는 사용할 수 있는 대중교통 경로가 없는 것으로 처리합니다. `EQUAL_POINTS`를 임의의 0분 경로로 만들지 않습니다. `INVALID_REQUEST`, 알 수 없는 상태·잘못된 응답·HTTP 오류는 정상 빈 결과와 구분합니다.

## 응답과 페이지

- `/places`와 가족 추천의 장소 항목에 `estimatedTravelMinutes`를 추가합니다. 이동 필터 사용 시 최소 총 초의 **분 단위 올림** 정수입니다. 예: 1799→30, 1800→30, 1801→31. 1801초는 30분 필터에 포함되지 않습니다.
- 이동 필터 미사용 시 null입니다. 공통 Place를 사용하는 기존 상세·찜 등의 다른 응답에서는 이 선택 필드가 생략될 수 있습니다.
- 판정에는 표시용 분이나 기존 durationMinutes를 사용하지 않습니다. durationMinutes는 계속 체류시간입니다.
- 응답은 기존 `{items,nextCursor}`입니다. 다음 페이지에는 같은 이동 조건과 cursor를 전달하고 조건 변경 시 cursor를 초기화합니다.
- 추천의 liveProviderConnected는 기존 **외부 장소 카탈로그 연결** 여부이며 대중교통 연결 여부가 아닙니다. 기존 조사 장소의 추천 보류 상태도 유지합니다. 현재 조사 자료의 연령·체류시간이 미확인이라면 이동 조건을 추가해도 가족 추천이 비어 있을 수 있습니다.
- 요청마다 공급자의 예상 시간을 새로 조회합니다. 요청 사이에 시간이 갱신될 수 있으며 고정 스냅샷 페이지나 실시간 승차 추적은 제공하지 않습니다.
- 장소 목록·가족 추천 응답에 `Cache-Control: private, no-store`를 보냅니다. 앱은 현재 검색 화면에 표시하는 동안만 경로 결과를 사용하고, 결과를 디스크·Room DB·파일에 저장하거나 다음 검색·다른 사용자 요청에 재사용하지 않습니다.

## 오류

| 응답 | 의미 |
| --- | --- |
| 400 | 출발 좌표·수단·시간 조합 또는 역·시간 조합, 기존 필터 오류 |
| 404 STATION_NOT_FOUND | 포함된 목록에 없는 ID. 역 다시 선택 |
| 404 | 가족·아이 접근 불가. 외부 호출 전 차단 |
| 503 TRANSIT_NOT_CONFIGURED | KAKAO_REST_API_KEY 미설정·유효하지 않은 키·공급자 API 권한 미설정. 역 검색·상세에는 발생하지 않음 |
| 503 TRANSIT_UNAVAILABLE | 공급자 HTTP/응답 형식 오류·타임아웃. 조건 유지 후 재시도 |
| 503 TRANSIT_BUSY | 인스턴스의 경로 요청 대기 한도 초과 |
| 503 TRANSIT_QUOTA_EXCEEDED | 서버 일일 호출 예산 또는 카카오 쿼터 소진. 조건을 유지하되 자동 반복 재시도하지 않음 |
| 429 | 역 검색/상세 요청 횟수 제한 |
| 200 빈 items | 정상 조회했지만 조건에 맞는 장소 없음 |

프론트는 검색 입력 디바운스를 적용하고 조건 변경 후 이전 응답을 취소/무시합니다. 실패를 역 없음·도착 가능 장소 없음으로 바꾸지 않습니다. 기존 문자열 기준역은 사용자에게 실제 역을 다시 선택받으며 구·동 조회도 계속 사용할 수 있습니다.

## 서버 환경·Render 설정

Render의 `airang-backend → Environment`에 서버 전용으로 등록합니다. 키는 앱이나 저장소에 넣지 않습니다.

```dotenv
KAKAO_REST_API_KEY=<카카오디벨로퍼스의 REST API 키>
TRANSIT_TIMEOUT_MS=3000
TRANSIT_SEARCH_TIMEOUT_MS=15000
TRANSIT_DAILY_CALL_LIMIT=900
```

- 무료 Render에서 역 검색·상세는 환경 변수 설정 없이 동작합니다. ODsay·TMAP을 호출하지 않으며 `ODSAY_API_KEY`, `TMAP_TRANSIT_API_KEY`, `TRANSIT_CACHE_TTL_SECONDS`는 제거해도 됩니다. 예전 키만 등록해 두어도 카카오 키로 대체되지 않습니다. 유료 고정 IP나 프록시는 필요 없습니다.
- **주소·장소 검색과 세 이동수단의 이동시간 필터**는 카카오 REST API 키를 사용합니다. 키 미설정 시 이들 요청은 503이며 기존 일반 장소 조회·역 검색·역 상세는 가능합니다. JavaScript·네이티브·어드민 키와 혼동하지 않습니다.
- 외부 호출별 제한: TRANSIT_TIMEOUT_MS 100~10000ms, 기본 3000.
- 역 해석 후 후보 필터의 전체 제한: TRANSIT_SEARCH_TIMEOUT_MS 100~60000ms, 기본 15000. 초과하면 진행 중 호출·대기를 취소하고 503입니다.
- 카카오 공식 답변에 따라 경로 원문·계산된 총시간·경로 없음 모두 **요청 간 TTL 캐시·DB·Redis·파일에 보관하지 않습니다.** TMAP의 기존 캐시와 관련 설정을 제거했습니다. 같은 사용자의 한 번의 목록 조회 안에서만 동일 목적지 좌표의 진행 중 호출·결과를 합치며, 요청이 끝나면 폐기합니다. 다른 HTTP 요청·다른 사용자 사이에는 합치지 않습니다.
- `TRANSIT_DAILY_CALL_LIMIT`은 1~1000, 기본900입니다. 프로세스별 호출 시도 예산을 한국 시간 자정에 초기화하며, 실패도 소비하고 예약을 동기 처리해 동시 요청의 초과 예약을 막습니다. 프로세스 재시작 시 초기화되며 다중 인스턴스·같은 키를 쓰는 다른 서비스와 공유되지 않습니다. 카카오 계정의 전역 쿼터나 결제 차단을 보장하는 장치가 아닙니다. 무료 범위만 쓰려면 **카카오 콘솔의 유료 API를 활성화하지 않습니다.**
- 카카오 `code=-10`은 쿼터 소진으로 구분해 해당 프로세스에서 그날 추가 호출을 중지합니다. 서버의 다음 한국 시간 날짜에 다시 확인하며, 카카오의 실제 일·월 쿼터가 여전히 소진됐다면 다시 차단됩니다. HTTP429는 30초 동안 호출을 쉬고 `TRANSIT_UNAVAILABLE`을 반환합니다. 자동 재시도·다른 키로 회피는 없습니다.
- 역 목록은 프로세스 시작 시 읽고 검증합니다. 소스·컴파일 결과에서 같은 파일을 사용하며 Docker 프로덕션 이미지에도 포함합니다. 외부 검색 캐시에 의존하지 않습니다.
- 인스턴스 전체 진행 중 경로 호출은 최대4개, 대기는 최대64개입니다. 여러 인스턴스의 전역 공급자 쿼터를 보장하는 분산 제한기는 아닙니다.

## 검증과 실연동 제한

공식 역 스냅샷의 모든 ID·좌표·중복을 검증하고 흑석·동작·이수 별칭·환승·전국 검색과 검색 없이 저장 ID 복원을 검사합니다. 카카오 HTTP 응답을 주입해 도보 포함 최소값, 초 단위 경계, 비대상 교통수단 제외, 장애·취소·캐시 미사용·일일 예산·쿼터 차단·429 대기를 검사합니다. 격리 PostgreSQL API 테스트는 실제 카카오 provider와 공식 역 목록을 연결한 응답 계약, 한 요청 안에서만 중복 좌표 합치기, 다음 요청 시 재조회, 쿼터 소진 503 전파를 검증합니다. 기존 100개 이상 후보 뒤 페이지 채움·UUID 누락/중복·가족/아이 권한·체류시간 조건도 유지합니다. 외부 응답은 가상 fixture이며 실제 경로 결과를 테스트 저장소에 보관하지 않습니다.

실제 카카오 키가 없어 **카카오 실계정 인증·실제 경로 품질·응답시간은 미검증**입니다. 키 등록 후 아래 절차로 스모크 검증이 필요합니다. 역 검색·상세에는 이 설정이 필요 없습니다.

기존 역 API는 PR #207에 도입되었습니다. 새 출발 위치 검색을 포함한 전체 API 목록은 [API inventory](api-inventory.json)에서 확인합니다.

2026-11-22 검증: Node 24.22.3·격리 PostgreSQL 17에서 전체 HTTP API **45스위트 271/271**, 단위 **76/76**, typecheck·build 통과. lint 오류0, 기존 `family-membership`·`retry-safety` 테스트 경고2건 유지. 역 데이터 메타데이터 변경 후 공식 XLSX에서 동일 JSON 재생성도 확인했습니다.

공식 출처·계약: [국가철도공단 전체 도시철도 역사정보](https://data.kric.go.kr/rips/M_01_01/detail.do?id=32), [공공데이터포털 이용 조건](https://www.data.go.kr/data/15013205/standard.do), [카카오맵 대중교통 REST API](https://developers.kakao.com/docs/ko/kakaomap/rest-api#public-transit), [쿼터](https://developers.kakao.com/docs/ko/getting-started/quota), [단기 캐시 불허 답변](https://devtalk.kakao.com/t/api-totaltime-caching/151653), [요청 시점 서버 중계·동일 작업의 중복 합치기·국외 IP 공식 답변](https://devtalk.kakao.com/t/api/152828).

## 기존 대중교통 운영 설정 참고

1. [카카오디벨로퍼스](https://developers.kakao.com/)에 로그인하고 AIRANG 앱을 생성하거나 기존 앱을 선택합니다. `[카카오맵] → [사용 설정] → ON`으로 활성화합니다. 앱 정보에서 **카카오맵 무료 쿼터** 배지를 확인합니다. 개발자 계정 기준 첫 활성화 앱에만 무료 쿼터가 적용되므로, 배지가 없다면 기존 무료 적용 앱을 확인해야 합니다. 유료 API·비즈월렛 결제 설정은 활성화하지 않습니다. [공식 설정 안내](https://developers.kakao.com/docs/ko/kakaomap/common)
2. `[앱] → [플랫폼 키] → [REST API 키]`를 확인해 Render 백엔드 Environment의 `KAKAO_REST_API_KEY`에 넣습니다. 키를 채팅·앱 소스·Git에 올리지 않습니다. 카카오 로그인이나 Android SDK를 새로 붙일 필요는 없습니다.
3. REST API 키의 호출 허용 IP 제한을 사용한다면, Render 서비스 `Connect → Outbound`에서 **현재** CIDR을 확인해 등록합니다. 사용자가 제공한 현재 값은 `74.220.52.0/24`, `74.220.60.0/24`입니다. 카카오는 CIDR·Subnet Mask 등록을 지원합니다. JavaScript SDK 도메인 등록과 혼동하지 않습니다. [공식 IP 설정](https://developers.kakao.com/docs/ko/app-setting/app#allow-ip)
4. 무료 한도는 2026-11-22 공식 문서 기준 대중교통 경로 조회 **일1,000건**, 전체 API 공통 **월300만건**입니다. 실제 적용 값·소모량은 앱 `[통계] → [쿼터]`에서 확인합니다. 앱 목록 검색 1회가 목적지 수만큼 여러 호출을 소비하며 1,000번의 앱 검색을 의미하지 않습니다. 무료 쿼터와 속도 제한은 변경될 수 있습니다. [공식 쿼터](https://developers.kakao.com/docs/ko/getting-started/quota)
5. PR 병합 및 Render의 변경 커밋 재배포 후 Bearer 인증으로 `GET /transit/stations?query=흑석` → 반환된 ID로 `GET /places?originStationId=...&maxTravelMinutes=30&limit=5`를 확인합니다. 적은 후보부터 검증하려면 기존 neighborhood 조건을 함께 사용합니다. 같은 역·좌표로 60·90분도 확인하고 표시 시간·초 단위 필터·다음 페이지를 점검합니다. 같은 동네라도 좌표가 없는 장소나 추천 검토 보류 데이터는 기존 규칙대로 제외됩니다.
6. 프론트는 기존 필드 그대로 연결하고, `TRANSIT_QUOTA_EXCEEDED`에서 “현재 이동시간 조회 한도를 사용했습니다” 등으로 안내하며 자동 반복 재시도를 중지합니다. 현재 검색 화면용 결과 외에 경로·예상 소요시간을 영구 저장하거나 다음 검색에 재사용하지 않습니다.

Render 환경 변수 등록·실제 키 검증·병합·배포는 이 PR 코드 수정만으로 완료되지 않습니다. `TRANSIT_DAILY_CALL_LIMIT=900`은 기본값이므로 별도 입력하지 않아도 됩니다.
