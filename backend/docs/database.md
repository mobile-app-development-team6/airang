# PostgreSQL 로컬 개발

운영 자원과 분리된 PostgreSQL 17을 사용합니다. 아래 비밀번호는 폐기 가능한 로컬 테스트 전용 예시입니다.

```sh
docker run --name airang-backend-test-db -e POSTGRES_USER=airang -e POSTGRES_PASSWORD=local-test-only -e POSTGRES_DB=airang_test -p 127.0.0.1:55432:5432 -d postgres:17
```

`.env.example`을 `.env`로 복사하고 `npm ci`, `npm run migration:run`, `npm run start:dev` 순서로 실행합니다. `DATABASE_URL`은 필수이고 애플리케이션 시작 시 DB 연결 실패를 숨기지 않습니다. `synchronize`와 시작 시 자동 migration은 꺼져 있습니다. DB 변경은 검토한 migration으로만 실행합니다. `migration:show`, `migration:run`, `migration:revert` 명령은 먼저 TypeScript를 빌드합니다. rollback은 마지막 migration이 만든 데이터를 삭제할 수 있으므로 로컬 테스트 DB에서만 검증했습니다.

첫 migration은 사용자 ID, 정규화된 unique 이메일, 비밀번호 해시, 표시 이름, 생성·수정 시각을 만듭니다. 인증 API 자체는 BE-05의 범위입니다. PostgreSQL 기본 `gen_random_uuid()`를 사용하며 확장을 자동 설치하지 않습니다. 비밀번호 해시는 기본 repository 조회에서 제외합니다. API 응답은 BE-05에서 명시적 DTO로 제한해야 합니다.

`DATABASE_SSL=true`는 인증서 검증을 포함한 TLS를 사용합니다. 운영 모드는 TLS를 요구합니다. URL의 SSL 관련 query parameter는 별도 정책을 덮어쓸 수 없도록 거부합니다. 이 작업에서 운영 DB를 생성하거나 연결하지 않았습니다.

PowerShell 검증:

```powershell
$env:DATABASE_URL='postgresql://airang:local-test-only@127.0.0.1:55432/airang_test'
$env:TEST_DATABASE_URL=$env:DATABASE_URL
npm.cmd run typecheck
npm.cmd run build
npm.cmd run lint
npm.cmd test
npm.cmd run test:integration
npm.cmd run migration:run
npm.cmd run test:e2e
```

통합 테스트는 명시적인 `TEST_DATABASE_URL`을 요구하고 loopback 호스트 및 `_test` DB명만 허용합니다. 매번 무작위 schema를 만들고 해당 schema만 제거합니다. 기존 DB 데이터는 초기화하지 않습니다. up/down/up, 반복 적용, 실제 저장·조회, 기본 해시 제외, 동시 중복 이메일 unique 제약, 이메일 정규화 CHECK, 트랜잭션 rollback을 검증합니다. 현재 DB 테스트에는 가족 FK가 없으며 가족 schema를 추가하는 BE-06에서 검증해야 합니다.

기존 Vitest 테스트를 보존하고 BE-04에서 Jest 계약 테스트, BE-05에서 Jest HTTP 통합을 추가했습니다. BE-02 초기 Node22.17/npm11.6 환경의 engine 경고를 확인했고 BE-05 이후 Node24.22.3을 사용합니다. 최신 migration 수와 검증 결과는 development-progress.md를 기준으로 확인합니다.

설정 근거: [TypeORM DataSource 옵션](https://typeorm.io/docs/data-source/data-source-options/), [Migration 설정](https://typeorm.io/docs/migrations/setup/), [NestJS TypeORM](https://docs.nestjs.com/data/typeorm).
