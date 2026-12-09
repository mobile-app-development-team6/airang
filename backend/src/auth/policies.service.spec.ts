import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { PoliciesService } from './policies.service.js';
import { authSettings } from './auth.settings.js';

describe('policy-free class project registration', () => {
  const service = new PoliciesService(
    {} as DataSource,
    new ConfigService({ NODE_ENV: 'production', AUTH_POLICY_DOCUMENTS: '' }),
  );
  const query = vi.fn();
  const manager = { query } as unknown as EntityManager;

  it('accepts registration without policies and does not invent consent records', async () => {
    expect(service.options()).toMatchObject({
      registrationEnabled: true,
      policies: [],
    });
    await service.record(manager, 'test-user');
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects a submitted consent when no matching document exists', async () => {
    await expect(
      service.record(manager, 'test-user', [
        { policyId: 'terms', version: 'v1', accepted: true },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(query).not.toHaveBeenCalled();
  });
});
describe('explicit public registration policy', () => {
  it('blocks new registration when public mode lacks documents, without changing class-project defaults', () => {
    const service = new PoliciesService(
      {} as DataSource,
      new ConfigService({
        NODE_ENV: 'production',
        AUTH_REQUIRE_POLICY_DOCUMENTS: 'true',
        AUTH_POLICY_DOCUMENTS: '',
      }),
    );
    expect(service.options()).toMatchObject({
      registrationEnabled: false,
      policies: [],
    });
    expect(() => service.requireRegistration()).toThrow(
      'Registration requires published terms and privacy documents',
    );
    expect(authSettings({ NODE_ENV: 'production' }).registrationEnabled).toBe(
      true,
    );
    expect(() =>
      authSettings({ AUTH_REQUIRE_POLICY_DOCUMENTS: 'yes' }),
    ).toThrow();
    expect(() =>
      authSettings({ AUTH_REQUIRE_POLICY_DOCUMENTS: true }),
    ).toThrow();
  });
});
