import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env.validation.js';

describe('validateEnvironment: tunable limits', () => {
  it('keeps transit optional and validates short deadlines, cache lifetime and server-only key shapes', () => {
    expect(validateEnvironment({})).toMatchObject({
      TRANSIT_TIMEOUT_MS: 3000,
      TRANSIT_SEARCH_TIMEOUT_MS: 15000,
      TRANSIT_DAILY_CALL_LIMIT: 900,
      TRANSIT_SEARCH_DAILY_CALL_LIMIT: 3000,
      TRANSIT_USER_SEARCHES_PER_MINUTE: 20,
    });
    expect(
      validateEnvironment({ TRANSIT_DAILY_CALL_LIMIT: '1000' })
        .TRANSIT_DAILY_CALL_LIMIT,
    ).toBe(1000);
    expect(
      validateEnvironment({ TRANSIT_SEARCH_DAILY_CALL_LIMIT: '100000' })
        .TRANSIT_SEARCH_DAILY_CALL_LIMIT,
    ).toBe(100000);
    for (const [name, value] of [
      ['TRANSIT_TIMEOUT_MS', '99'],
      ['TRANSIT_TIMEOUT_MS', '10001'],
      ['TRANSIT_SEARCH_TIMEOUT_MS', '60001'],
      ['TRANSIT_DAILY_CALL_LIMIT', '0'],
      ['TRANSIT_DAILY_CALL_LIMIT', '1001'],
      ['TRANSIT_SEARCH_DAILY_CALL_LIMIT', '0'],
      ['TRANSIT_SEARCH_DAILY_CALL_LIMIT', '100001'],
      ['TRANSIT_USER_SEARCHES_PER_MINUTE', '0'],
      ['TRANSIT_USER_SEARCHES_PER_MINUTE', '601'],
    ] as const) {
      expect(() => validateEnvironment({ [name]: value })).toThrow(name);
    }
    for (const name of ['KAKAO_REST_API_KEY']) {
      expect(() =>
        validateEnvironment({ [name]: 'sensitive-test-value\r\ninjected' }),
      ).toThrow(`${name} must be a single-line string`);
      expect(() => validateEnvironment({ [name]: 42 })).toThrow(
        `${name} must be a single-line string`,
      );
    }
  });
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
