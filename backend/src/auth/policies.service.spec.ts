import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { PoliciesService } from './policies.service.js';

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
