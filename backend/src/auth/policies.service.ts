import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { authSettings } from './auth.settings.js';
import type { PolicyConsentDto } from './recovery.dto.js';
import { googleBrowserEnvironmentKeys } from './google-browser.settings.js';
@Injectable()
export class PoliciesService {
  readonly settings: ReturnType<typeof authSettings>;
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.settings = authSettings(
      Object.fromEntries(
        [
          'NODE_ENV',
          'GOOGLE_CLIENT_IDS',
          ...googleBrowserEnvironmentKeys,
          'MAIL_PROVIDER',
          'RESEND_API_KEY',
          'MAIL_FROM',
          'PASSWORD_RESET_URL',
          'AUTH_POLICY_DOCUMENTS',
          'AUTH_REQUIRE_POLICY_DOCUMENTS',
        ].map((k) => [k, config.get(k)]),
      ),
    );
  }
  options() {
    return {
      googleEnabled: this.settings.googleClientIds.length > 0,
      googleBrowserEnabled: this.settings.googleBrowserEnabled,
      googleClientId: this.settings.googleClientIds[0] ?? null,
      passwordResetEnabled: this.settings.mailEnabled,
      registrationEnabled: this.settings.registrationEnabled,
      policies: this.settings.policies,
    };
  }
  requireRegistration() {
    if (!this.settings.registrationEnabled)
      throw new ServiceUnavailableException({
        code: 'POLICY_NOT_CONFIGURED',
        message: 'Registration requires published terms and privacy documents',
      });
  }
  async record(
    m: EntityManager,
    user: string,
    consents: PolicyConsentDto[] = [],
  ) {
    const docs = this.settings.policies;
    if (
      consents.some(
        (c) =>
          !docs.some((d) => d.id === c.policyId && d.version === c.version),
      ) ||
      docs.some(
        (d) =>
          !consents.some(
            (c) =>
              c.policyId === d.id &&
              c.version === d.version &&
              (!d.required || c.accepted),
          ),
      )
    )
      throw new BadRequestException({
        code: 'POLICY_CONSENT_REQUIRED',
        message: 'Review the current policy versions and required consents',
      });
    for (const c of consents) {
      const doc = docs.find((d) => d.id === c.policyId)!;
      // The history records decisions, not requests: saving the decision that
      // is already the latest one for this document and version (a retry
      // after a lost response, or "save" without a change) adds nothing.
      await m.query(
        `INSERT INTO user_policy_consents(user_id,policy_id,version,accepted,document_url)
        SELECT $1::uuid,$2::varchar,$3::varchar,$4::boolean,$5::text WHERE $4::boolean IS DISTINCT FROM (
          SELECT accepted FROM user_policy_consents WHERE user_id=$1::uuid AND policy_id=$2::varchar AND version=$3::varchar ORDER BY recorded_at DESC,id DESC LIMIT 1)`,
        [user, c.policyId, c.version, c.accepted, doc.url],
      );
    }
  }
  async list(user: string) {
    return {
      items: await this.db.query(
        'SELECT policy_id AS "policyId",version,accepted,document_url AS url,recorded_at AS "recordedAt" FROM user_policy_consents WHERE user_id=$1 ORDER BY recorded_at,id',
        [user],
      ),
    };
  }
  async update(user: string, consents: PolicyConsentDto[]) {
    await this.db.transaction(async (m) => {
      const rows = await m.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [user],
      );
      if (!rows.length) throw new BadRequestException();
      await this.record(m, user, consents);
    });
    return this.list(user);
  }
}
