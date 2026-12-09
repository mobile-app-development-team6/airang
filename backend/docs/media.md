# BE-10 비공개 사진·음성

POST `/api/v1/families/:familyId/media`는 Bearer 인증과 가족 소속을 검증하고 multipart `file`, `purpose`(image/voice/recording), `idempotencyKey`(UUID)를 받습니다. 인증된 사용자·가족·키로 중복을 제한하고 정규화한 파일 hash 및 purpose가 다른 키 재사용은 409입니다. 업로드는 IP당 route 기준 60초에 10회로 제한합니다.

이미지는 JPEG/PNG/WebP의 실제 형식과 MIME을 대조하고 10MiB·2천만 픽셀을 제한합니다. Sharp로 회전 정보를 적용하고 최대 2048×2048 WebP로 재인코딩하며 EXIF 등 메타데이터를 복사하지 않습니다. GIF·SVG·애니메이션·잘못된 파일은 거부합니다. 음성은 PCM 16-bit mono WAV만 허용하고 RIFF 크기·chunk 경계·sample rate·byte rate·block alignment·실제 data 길이를 검증합니다. 허용 sample rate는 16/22.05/24/44.1/48kHz입니다. 목소리 등록용 `voice`는 60~120초, 문장 직접 녹음용 `recording`은 1~120초를 받습니다. 부가 chunk는 제거하고 fmt/data만 재작성합니다. MP3 변환이나 음성 품질·화자 등록 성공 판정은 하지 않습니다.

multipart 전체 파일 한도는 12MiB이고 가족별 ready/deleting 파일 합계 한도는 100MiB입니다. 클라이언트 파일명은 저장 경로에 사용하지 않습니다. `MEDIA_ROOT`는 `backend/.data/` 안의 상대 디렉터리만 허용하며 기본값은 `.data/media`입니다. 실제 경로도 검사합니다. 난수 UUID 파일명, 임시 파일 후 rename, DB transaction을 사용하며 실패 시 정리합니다. DB 실패·프로세스 강제 종료 간 filesystem/DB 원자성의 완전한 보장은 아니므로 강제 종료 후 orphan 파일 정리는 별도 점검이 필요합니다. `.data/`는 Git에서 제외합니다.

- GET `/api/v1/media/:id`: 가족 소속을 검증한 제한된 메타데이터(id/purpose/contentType/bytes/createdAt)
- GET `/api/v1/media/:id/content`: 가족 권한을 다시 확인한 실제 파일. nosniff 적용. 사진과 문장 녹음은 `ETag`와 `Cache-Control: private, no-cache`로 보냅니다. 파일은 ID가 같으면 내용이 바뀌지 않으므로 ETag는 미디어 ID이고 파일 hash를 드러내지 않습니다. 클라이언트가 `If-None-Match`를 보내면 권한을 다시 확인한 뒤 저장소를 읽지 않고 304로 답합니다. `no-cache`는 사본을 쓸 때마다 서버에 다시 묻게 하므로, 가족에서 나간 사람의 사본은 더 이상 유효하다고 답하지 않습니다. 다만 `no-store`와 달리 기기의 HTTP 캐시에 바이트가 남을 수 있습니다. 목소리 등록 녹음(`voice`)은 지금처럼 `private, no-store`이며 ETag가 없습니다. Range 요청은 지원하지 않습니다.
- DELETE `/api/v1/media/:id`: uploader 또는 family owner만 삭제, 완료 시 204

공개 파일 URL이나 정적 디렉터리를 제공하지 않습니다. 파일 hash·저장 경로·원래 파일명은 응답하지 않습니다. BE-16에서 raw voice 등록 샘플은 uploader만 읽도록 제한했습니다(가족 owner도 다른 사람의 샘플을 다운로드할 수 없음). 목적 recording의 직접 낭독은 기존 가족 권한을 사용합니다. 삭제는 DB state를 deleting으로 커밋해 읽기를 차단하고 실제 파일을 제거한 뒤 deleted로 바꿉니다. 제거 실패는 503 `MEDIA_UNAVAILABLE`이며 deleting을 유지해 같은 요청으로 재시도할 수 있습니다. deleted의 과거 생성 키 재시도로 파일을 되살리지 않습니다. 목소리 삭제나 가족 구성원 제거처럼 서버가 대신 `deleting`으로 바꾼 파일, 그리고 삭제에 실패해 `deleting`에 남은 파일은 hosted cleanup이 1분마다 최대 20개씩 다시 지웁니다. 수동으로는 `npm run cleanup:media`(한 번에 최대 100개)를 실행하며, 남은 파일이 있으면 종료 코드 2입니다. 계속 실패하는 파일이 뒤의 파일을 막지 않도록 지난 실행이 멈춘 자리부터 이어서 처리합니다.

올린 사람은 가족을 나가거나 제거된 뒤에도 자기 파일을 삭제할 수 있습니다. 조회는 여전히 가족 소속이 필요합니다. 계정·가족 정리 시 이 절차를 호출해야 하며 단순 FK cascade만으로 물리 파일이 지워지는 것은 아닙니다.

`Media1794480600000` migration에 가족·사용자 FK와 멱등 unique·조회 인덱스를 추가했습니다. Node 24.22.3·실제 PostgreSQL에서 전체 Jest HTTP35(미디어6 추가), migration 전체 up/down/up 통합, health E2E, typecheck/build/lint 통과. 실제 multipart·이미지 재인코딩·EXIF 제거·WAV bytes·타 가족/삭제 권한·대용량·중복·변경 payload·물리 삭제 및 실패 후 재시도를 검증했습니다. 테스트 디렉터리는 backend/.data 내 검증된 경로만 정리합니다. 외부 저장소·실제 Android 녹음·AI 화자 등록은 미연동이며 배포·클라우드는 구성하지 않았습니다.
