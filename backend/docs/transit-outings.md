# 기준역·대중교통 이동시간 기반 나들이 조회 (#206)

2026-11-22. 기존 구·동 필터와 장소 체류시간 조건을 유지하면서 실제 역 좌표에서 장소 좌표까지의 대중교통 이동시간을 추가로 계산합니다. Android의 구·동 별칭을 실제 역으로 자동 변환하지 않습니다.

## 역 선택 API

Bearer 인증이 필요합니다.

```http
GET /api/v1/transit/stations?query=흑석&limit=20
GET /api/v1/transit/stations/odsay:222
```

검색어는 NFC 정규화·공백 제거 후 2~80자, limit은 기본 20·최대 50입니다. ODsay의 stationClass=2 지하철역만 검색합니다. 아래는 가상 응답입니다. 실제 ID·좌표는 검색 결과를 사용하세요.

```json
{
  "items": [{
    "id": "odsay:222",
    "name": "예시역",
    "line": "예시노선",
    "longitude": 127.027,
    "latitude": 37.497
  }]
}
```

상세 GET은 항목 하나를 반환합니다. 같은 이름·환승 노선은 별도 ID일 수 있으므로 **역명과 노선을 표시하고 선택한 id를 저장**합니다. 서버 재시작·다른 기기에서도 ID로 공급자 상세를 조회해 좌표를 복구합니다. 앱에서 임의 ID·구동 별칭·클라이언트 출발 좌표를 보내지 않습니다. 두 API는 `Cache-Control: private, no-store`, 분당 30회 제한입니다.

## 이동시간 필터

```http
GET /api/v1/places?originStationId=odsay:222&maxTravelMinutes=30&limit=20
GET /api/v1/families/{familyId}/place-recommendations?childId={childId}&originStationId=odsay:222&maxTravelMinutes=60&maxDurationMinutes=90
```

| 필드 | 의미 |
| --- | --- |
| originStationId | 역 검색의 id. `odsay:<양의 정수>` |
| maxTravelMinutes | **30·60·90** 중 하나. 도보 포함 대중교통 이동시간 |
| maxDurationMinutes | 기존 **장소 체류시간**. 기존 검증·추천 보류 제외 조건 유지 |
| district/neighborhood/ageMonths | 기존 장소 목록 필터 유지 |
| childId | 가족 추천 필수. 월령은 서버 계산, ageMonths 입력은 계속 거부 |
| limit/cursor | 기존 UUID 오름차순 페이지 계약 유지 |

originStationId와 maxTravelMinutes는 **둘 다 생략하거나 둘 다 전달**합니다. 한 개만 전달하거나 잘못된 시간·역 ID 형식은 400입니다. 가족 추천은 가족·아이 권한을 확인한 뒤 외부 경로를 조회합니다.

1. 기존 게시·구동·월령·체류시간·추천 검토 조건으로 후보를 조회합니다.
2. 역 WGS84 좌표와 후보의 `details.location`을 사용합니다. 장소 대표점을 검증된 입구로 단정하지 않습니다.
3. TMAP 대중교통 요약 API를 count=10으로 호출하고 반환된 pathType **1(지하철)·2(버스)·3(버스+지하철)**만 대상으로 합니다. 기차·고속버스·항공·해운은 제외합니다.
4. 도보가 이미 포함된 **totalTime(초)**의 최소값으로 판정합니다. 도보를 빼거나 다시 더하지 않습니다. 공급자가 반환한 경로 집합의 최소값이며 모든 가능한 경로를 완전 탐색한다는 뜻은 아닙니다.
5. `minimumSeconds <= maxTravelMinutes * 60`인 장소만 남깁니다. **1800초는 30분 포함, 1801초는 제외**입니다. 60·90분도 같은 규칙입니다.
6. 탈락한 후보 뒤의 카탈로그 청크도 계속 검사하여 요청한 페이지와 다음 적격 항목 존재 여부를 계산합니다. 카탈로그 페이지를 먼저 잘라 놓고 그 안에서만 필터하지 않습니다.

좌표 미확인·잘못된 좌표·다른 좌표계·경로 없음은 시간 필터 결과에서 제외합니다. 직선거리/속도 추정이나 0분으로 대체하지 않습니다. 공급자 오류·제한·타임아웃은 빈 목록·부분 결과로 바꾸지 않고 503을 반환합니다.

## 응답과 페이지

- `/places`와 가족 추천의 장소 항목에 `estimatedTravelMinutes`를 추가합니다. 이동 필터 사용 시 최소 총 초의 **분 단위 올림** 정수입니다. 예: 1799→30, 1800→30, 1801→31. 1801초는 30분 필터에 포함되지 않습니다.
- 이동 필터 미사용 시 null입니다. 공통 Place를 사용하는 기존 상세·찜 등의 다른 응답에서는 이 선택 필드가 생략될 수 있습니다.
- 판정에는 표시용 분이나 기존 durationMinutes를 사용하지 않습니다. durationMinutes는 계속 체류시간입니다.
- 응답은 기존 `{items,nextCursor}`입니다. 다음 페이지에는 같은 역·시간·기타 조건과 cursor를 전달하고 조건 변경 시 cursor를 초기화합니다.
- 추천의 liveProviderConnected는 기존 **외부 장소 카탈로그 연결** 여부이며 대중교통 연결 여부가 아닙니다. 기존 조사 장소의 추천 보류 상태도 유지합니다. 현재 조사 자료의 연령·체류시간이 미확인이라면 이동 조건을 추가해도 가족 추천이 비어 있을 수 있습니다.
- 공급자의 예상 시간과 짧은 캐시를 사용합니다. 요청 사이에 시간이 갱신될 수 있으며 고정 스냅샷 페이지나 실시간 승차 추적은 제공하지 않습니다.

## 오류

| 응답 | 의미 |
| --- | --- |
| 400 | 역·시간 필드 쌍/형식/허용 값 또는 기존 필터 오류 |
| 404 STATION_NOT_FOUND | 공급자가 역 없음을 명시. 역 다시 선택 |
| 404 | 가족·아이 접근 불가. 외부 호출 전 차단 |
| 503 TRANSIT_NOT_CONFIGURED | 필요한 서버 키 미설정 |
| 503 TRANSIT_UNAVAILABLE | 공급자 HTTP/응답 형식 오류·타임아웃. 조건 유지 후 재시도 |
| 503 TRANSIT_BUSY | 인스턴스의 경로 요청 대기 한도 초과 |
| 429 | 역 검색/상세 요청 횟수 제한 |
| 200 빈 items | 정상 조회했지만 조건에 맞는 장소 없음 |

프론트는 검색 입력 디바운스를 적용하고 조건 변경 후 이전 응답을 취소/무시합니다. 실패를 역 없음·도착 가능 장소 없음으로 바꾸지 않습니다. 기존 문자열 기준역은 사용자에게 실제 역을 다시 선택받으며 구·동 조회도 계속 사용할 수 있습니다.

## 서버 환경·Render 설정

Render의 `airang-backend → Environment`에 서버 전용으로 등록합니다. 키는 앱이나 저장소에 넣지 않습니다.

```dotenv
ODSAY_API_KEY=<ODsay 서버 애플리케이션 키>
TMAP_TRANSIT_API_KEY=<TMAP 대중교통 API appKey>
TRANSIT_TIMEOUT_MS=3000
TRANSIT_SEARCH_TIMEOUT_MS=15000
TRANSIT_CACHE_TTL_SECONDS=120
```

- 역 검색·상세에는 ODsay, 이동시간 필터에는 **두 키 모두** 필요합니다. 미설정이어도 기존 조회와 서버 기동은 유지되고 새 기능 호출만 503입니다.
- 공급자별 대중교통 상품 이용 권한·허용 IP/도메인·할당량은 실제 계정 콘솔에서 확인해야 합니다. 다른 상품 키가 자동으로 이 권한을 준다고 가정하지 않습니다. 키 발급·상품 이용 신청/결제는 수행하지 않았으며 가격·무료량을 고정 수치로 약속하지 않습니다.
- 외부 호출별 제한: TRANSIT_TIMEOUT_MS 100~10000ms, 기본 3000.
- 역 해석 후 후보 필터의 전체 제한: TRANSIT_SEARCH_TIMEOUT_MS 100~60000ms, 기본 15000. 초과하면 진행 중 호출·대기를 취소하고 503입니다.
- 경로 캐시: TRANSIT_CACHE_TTL_SECONDS 0~300초, 기본120. 0은 비활성화입니다. 좌표별 키이며 경로 없음은 캐시하지만 공급자 장애는 저장하지 않습니다.
- 역 검색은 60초, 역 상세는 1시간 메모리 캐시이며 각각 최대1000개입니다. 캐시가 없어도 ID 상세 조회로 복구합니다.
- 인스턴스 전체 진행 중 경로 호출은 최대4개, 대기는 최대64개입니다. 여러 인스턴스의 전역 공급자 쿼터를 보장하는 분산 제한기는 아닙니다.

## 검증과 실연동 제한

공식 계약을 바탕으로 HTTP 응답을 주입해 역 검색·상세, 도보 포함 최소값, 초 단위 경계, 비버스/비지하철 제외, 장애·취소·캐시를 검사합니다. 격리 PostgreSQL API 테스트는 100개 이상 후보 뒤의 적격 장소까지 페이지를 채우고 UUID 누락·중복, 가족/아이 권한, 기존 체류시간 조건 유지 여부를 확인합니다.

실제 외부 키가 없어 **실계정 인증·할당량·실제 경로 품질은 미검증**입니다. 키 등록 후 같은 역/장소 좌표로 공급자 스모크 검증이 필요합니다. 이번 요청은 PR 생성까지이며 merge·배포하지 않습니다.

검증 결과: Node 24.22.3·로컬 PostgreSQL 17에서 전체 HTTP API 44스위트 **270/270**, 단위 **66/66**, typecheck·build 통과. lint 오류는 없으며 기존 `family-membership`·`retry-safety` 테스트의 sort 비교 함수 경고 2건은 변경하지 않았습니다. Swagger의 실제 경로 inventory는 **112개**입니다.

공식 계약: [ODsay 역 검색·상세](https://lab.odsay.com/guide/releaseReference), [TMAP 요약 경로·초 단위 totalTime·pathType](https://transit.tmapmobility.com/docs/routes/sub), [TMAP appKey·이용절차](https://transit.tmapmobility.com/guide/procedure).
