# BE-14 홈·주간 리포트

GET `/api/v1/families/:familyId/dashboard`와 `/weekly-report?weekOf=YYYY-MM-DD`를 제공합니다. Bearer·DB 가족 membership을 검증하고 REPEATABLE READ + READ ONLY 트랜잭션에서 일관된 snapshot으로 조회합니다. 새 통계용 저장 테이블이나 가짜 기본 활동은 만들지 않습니다.

weekly-report는 한국 시간 월요일00:00 포함~다음 월요일00:00 제외 구간을 사용합니다. weekOf가 없으면 서버 시각을 Asia/Seoul로 변환하고 해당 주를 선택합니다. 반환값은 weekStart/weekEndExclusive/timezone/generatedAt, activityCount/durationSeconds/activeDays, byKind/play·outing·story·memory, 반응별 집계, 7일 daily, 아이별 집계입니다. soft delete된 활동은 제외합니다. byChild의 이름은 현재 가족 프로필을 사용하며 활동 상세의 원래 이름 snapshot은 바꾸지 않습니다.

dashboard는 가족·멤버 수, 활성 아이, 오늘 집계, 이번 주 리포트, 최근 활동 최대3개, 마지막으로 저장한 추천 ID(없으면 null)를 반환합니다. 실제 기록이 없으면 횟수·시간은 0, 최근 목록은 빈 배열입니다. 이는 저장된 사실의 `activity-aggregate-v1`이며 AI 발달 평가·실제 AI 분석으로 표시하지 않습니다. 설정의 weeklyReportEnabled는 향후 자동 전달 선호이며 명시적 GET 요청의 가족 권한을 대체하지 않습니다.

Node24.22.3·PostgreSQL17에서 전체 Jest HTTP51(리포트3 추가), typecheck/build/lint 통과. 실제 HTTP로 기록을 저장해 한국 월요일 경계의 양쪽 1ms, 62+125=187초 정확한 합계·반응·일별/아이별 값, 삭제 제외, dashboard 오늘/최근 목록, 빈 상태, 가족 격리 및 잘못된 날짜를 검증했습니다. 조회가 원본 활동 수를 변경하지 않는 것도 확인했습니다. 실제 Android 연결·외부 AI 분석은 미검증입니다.
