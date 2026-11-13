import { BadRequestException } from '@nestjs/common';
import {
  parseCreateShortStory,
  parseDeleteShortStory,
} from './short-story-request.js';

const body = (overrides: Record<string, unknown> = {}) => ({
  familyId: 'family-1',
  idempotencyKey: 'activity-1',
  childName: '지우',
  ageMonths: 42,
  playTitle: '종이컵 탑 쌓기',
  category: '마음',
  reaction: '즐거워요',
  memo: '탑이 무너져도 깔깔 웃었어요',
  ...overrides,
});

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as {
      code: string;
      message: string;
    };
    expect(response.code).toBe('INVALID_REQUEST');
    return response.message;
  }
  throw new Error('expected the request to be rejected');
}

const fingerprint = (overrides: Record<string, unknown> = {}) =>
  parseCreateShortStory(body(overrides), undefined).fingerprint;

describe('parseCreateShortStory', () => {
  it('reads the ids and the facts of the record', () => {
    expect(parseCreateShortStory(body(), 'activity-1')).toMatchObject({
      familyId: 'family-1',
      idempotencyKey: 'activity-1',
      facts: {
        childName: '지우',
        ageMonths: 42,
        playTitle: '종이컵 탑 쌓기',
        category: '마음',
        reaction: '즐거워요',
        memo: '탑이 무너져도 깔깔 웃었어요',
      },
    });
  });

  it('treats a missing or empty memo and kind of play as none', () => {
    for (const overrides of [
      { memo: undefined, category: undefined },
      { memo: null, category: null },
      { memo: '   ', category: null },
    ]) {
      expect(
        parseCreateShortStory(body(overrides), undefined).facts,
      ).toMatchObject({ memo: null, category: null });
    }
  });

  it('trims the name and the title and keeps a memo of several lines', () => {
    const { facts } = parseCreateShortStory(
      body({
        childName: ' 지우 ',
        playTitle: ' 컵 쌓기 ',
        memo: '첫 줄\n둘째 줄',
      }),
      undefined,
    );
    expect(facts.childName).toBe('지우');
    expect(facts.playTitle).toBe('컵 쌓기');
    expect(facts.memo).toBe('첫 줄\n둘째 줄');
  });

  it('accepts values at the backend limits', () => {
    expect(() =>
      parseCreateShortStory(
        body({
          childName: '가'.repeat(40),
          playTitle: '나'.repeat(120),
          memo: '다'.repeat(200),
          ageMonths: 0,
        }),
        undefined,
      ),
    ).not.toThrow();
  });

  it('counts an emoji in a name as one character', () => {
    expect(() =>
      parseCreateShortStory(
        body({ childName: `${'가'.repeat(39)}💛` }),
        undefined,
      ),
    ).not.toThrow();
  });

  it('gives the same fingerprint for the same record, whatever the key', () => {
    expect(fingerprint()).toBe(fingerprint());
    expect(fingerprint({ idempotencyKey: 'activity-2' })).toBe(fingerprint());
  });

  it.each([
    ['the family', { familyId: 'family-2' }],
    ['the name', { childName: '서연' }],
    ['the age', { ageMonths: 43 }],
    ['the play', { playTitle: '표정 따라 하기' }],
    ['the kind of play', { category: '몸짓' }],
    ['the reaction', { reaction: '아쉬워요' }],
    ['the memo', { memo: '다른 한 줄' }],
  ])('changes the fingerprint when %s changes', (_label, overrides) => {
    expect(fingerprint(overrides)).not.toBe(fingerprint());
  });

  it.each([
    ['a string', 'hello'],
    ['null', null],
    ['an array', [body()]],
  ])('rejects a body that is %s', (_label, value) => {
    expect(messageOf(() => parseCreateShortStory(value, undefined))).toContain(
      'JSON object',
    );
  });

  it.each([
    ['familyId', { familyId: 'family 1' }],
    ['idempotencyKey', { idempotencyKey: undefined }],
    ['childName', { childName: '' }],
    ['childName', { childName: '   ' }],
    ['childName', { childName: '가'.repeat(41) }],
    ['childName', { childName: '지우\n서연' }],
    ['childName', { childName: 7 }],
    ['playTitle', { playTitle: undefined }],
    ['playTitle', { playTitle: '나'.repeat(121) }],
    ['ageMonths', { ageMonths: '42' }],
    ['ageMonths', { ageMonths: 3.5 }],
    ['ageMonths', { ageMonths: -1 }],
    ['ageMonths', { ageMonths: 217 }],
    ['reaction', { reaction: '좋아요' }],
    ['reaction', { reaction: undefined }],
    ['category', { category: '' }],
    ['category', { category: '가'.repeat(41) }],
    ['memo', { memo: '다'.repeat(201) }],
    ['memo', { memo: 5 }],
  ])('rejects a bad %s', (name, overrides) => {
    expect(
      messageOf(() => parseCreateShortStory(body(overrides), undefined)),
    ).toContain(name);
  });

  it('does not repeat the rejected value in the message', () => {
    const secret = '비밀스러운이름'.repeat(8);
    expect(
      messageOf(() =>
        parseCreateShortStory(body({ childName: secret }), undefined),
      ),
    ).not.toContain('비밀');
  });

  it('rejects a header that names another key', () => {
    expect(
      messageOf(() => parseCreateShortStory(body(), 'activity-2')),
    ).toContain('Idempotency-Key');
  });
});

describe('parseDeleteShortStory', () => {
  it('reads the key from the path and the family from the body', () => {
    expect(
      parseDeleteShortStory('activity-1', { familyId: 'family-1' }),
    ).toEqual({ familyId: 'family-1', requestKey: 'activity-1' });
  });

  it.each([
    ['requestKey', 'not a key', { familyId: 'family-1' }],
    ['familyId', 'activity-1', {}],
    ['familyId', 'activity-1', undefined],
    ['familyId', 'activity-1', 'family-1'],
  ])('rejects a bad %s', (name, key, value) => {
    expect(messageOf(() => parseDeleteShortStory(key, value))).toContain(name);
  });
});
