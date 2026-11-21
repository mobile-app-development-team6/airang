import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env.validation.js';

describe('validateEnvironment: tunable limits', () => {
  it('keeps the earlier fixed values when nothing is set', () => {
    expect(validateEnvironment({})).toMatchObject({
      TRUST_PROXY: 0,
      AI_TIMEOUT_MS: 5000,
      AI_REGISTER_TIMEOUT_MS: 20000,
      AI_RETRIES: 2,
      AI_RETRY_BASE_MS: 25,
    });
  });

  it('reads an empty value as unset, not as zero', () => {
    expect(
      validateEnvironment({
        TRUST_PROXY: '',
        AI_TIMEOUT_MS: '',
        AI_REGISTER_TIMEOUT_MS: '',
        AI_RETRIES: '',
        AI_RETRY_BASE_MS: '',
      }),
    ).toMatchObject({
      TRUST_PROXY: 0,
      AI_TIMEOUT_MS: 5000,
      AI_REGISTER_TIMEOUT_MS: 20000,
      AI_RETRIES: 2,
      AI_RETRY_BASE_MS: 25,
    });
  });

  it('accepts values in range and never lets registration be shorter than other calls by default', () => {
    expect(
      validateEnvironment({
        TRUST_PROXY: '2',
        AI_TIMEOUT_MS: '30000',
        AI_RETRIES: '0',
        AI_RETRY_BASE_MS: ' 500 ',
      }),
    ).toMatchObject({
      TRUST_PROXY: 2,
      AI_TIMEOUT_MS: 30000,
      AI_REGISTER_TIMEOUT_MS: 30000,
      AI_RETRIES: 0,
      AI_RETRY_BASE_MS: 500,
    });
    expect(
      validateEnvironment({ AI_REGISTER_TIMEOUT_MS: '45000' })
        .AI_REGISTER_TIMEOUT_MS,
    ).toBe(45000);
  });

  it.each([
    ['TRUST_PROXY', '6'],
    ['TRUST_PROXY', 'true'],
    ['TRUST_PROXY', '-1'],
    ['AI_TIMEOUT_MS', '99'],
    ['AI_TIMEOUT_MS', '60001'],
    ['AI_TIMEOUT_MS', '5e3'],
    ['AI_TIMEOUT_MS', '0x40'],
    ['AI_REGISTER_TIMEOUT_MS', '1.5'],
    ['AI_RETRIES', '4'],
    ['AI_RETRY_BASE_MS', '5001'],
  ])('rejects %s=%s with the name of the setting', (name, value) => {
    expect(() => validateEnvironment({ [name]: value })).toThrow(
      `${name} must be an integer between`,
    );
  });
});
