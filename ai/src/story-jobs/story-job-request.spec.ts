import { BadRequestException } from '@nestjs/common';
import { parseCreateStoryJob } from './story-job-request.js';

const sentence = (id: string, text = '옛날 옛날에.', voiceId = 'v_mom') => ({
  sentenceId: id,
  text,
  voiceId,
});
const body = (overrides: Record<string, unknown> = {}) => ({
  familyId: 'family-1',
  storyId: 'haedal',
  idempotencyKey: 'attempt-1',
  sentences: [sentence('s1'), sentence('s2', '호랑이가 나타났어요.', 'v_dad')],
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
  parseCreateStoryJob(body(overrides), undefined).fingerprint;

describe('parseCreateStoryJob', () => {
  it('keeps the ids and the sentences in order', () => {
    expect(parseCreateStoryJob(body(), 'attempt-1')).toMatchObject({
      familyId: 'family-1',
      storyId: 'haedal',
      idempotencyKey: 'attempt-1',
      sentences: [
        { sentenceId: 's1', text: '옛날 옛날에.', voiceId: 'v_mom' },
        { sentenceId: 's2', text: '호랑이가 나타났어요.', voiceId: 'v_dad' },
      ],
    });
  });

  it('drops fields the contract does not have', () => {
    const request = parseCreateStoryJob(
      body({ sentences: [{ ...sentence('s1'), speed: 2, extra: true }] }),
      undefined,
    );
    expect(request.sentences[0]).toEqual(sentence('s1'));
  });

  it('gives the same fingerprint for the same request, whatever the key', () => {
    expect(fingerprint()).toBe(fingerprint());
    expect(fingerprint({ idempotencyKey: 'attempt-2' })).toBe(fingerprint());
  });

  it.each([
    ['the family', { familyId: 'family-2' }],
    ['the story', { storyId: 'tortoise' }],
    ['a text', { sentences: [sentence('s1', '다른 문장.'), sentence('s2')] }],
    ['a voice', { sentences: [sentence('s1', '옛날 옛날에.', 'v_dad')] }],
    ['a sentence id', { sentences: [sentence('s9')] }],
    [
      'the order',
      {
        sentences: [
          sentence('s2', '호랑이가 나타났어요.', 'v_dad'),
          sentence('s1'),
        ],
      },
    ],
  ])('changes the fingerprint when %s changes', (_label, overrides) => {
    expect(fingerprint(overrides)).not.toBe(fingerprint());
  });

  it.each([
    ['a string', 'hello'],
    ['null', null],
    ['an array', [body()]],
  ])('rejects a body that is %s', (_label, value) => {
    expect(messageOf(() => parseCreateStoryJob(value, undefined))).toContain(
      'JSON object',
    );
  });

  it.each([
    ['familyId', { familyId: 'family 1' }],
    ['storyId', { storyId: undefined }],
    ['idempotencyKey', { idempotencyKey: 'k'.repeat(129) }],
  ])('rejects a bad %s', (name, overrides) => {
    expect(
      messageOf(() => parseCreateStoryJob(body(overrides), undefined)),
    ).toContain(name);
  });

  it('rejects a header that names another key', () => {
    expect(messageOf(() => parseCreateStoryJob(body(), 'attempt-2'))).toContain(
      'Idempotency-Key',
    );
  });

  it.each([
    ['missing', undefined],
    ['not a list', 'sentences'],
    ['empty', []],
    ['over 500', Array.from({ length: 501 }, (_, i) => sentence(`s${i}`))],
  ])('rejects sentences that are %s', (_label, sentences) => {
    expect(
      messageOf(() => parseCreateStoryJob(body({ sentences }), undefined)),
    ).toContain('1-500 items');
  });

  it('accepts exactly 500 sentences', () => {
    const sentences = Array.from({ length: 500 }, (_, i) => sentence(`s${i}`));
    expect(
      parseCreateStoryJob(body({ sentences }), undefined).sentences,
    ).toHaveLength(500);
  });

  it.each([
    ['sentences[1].sentenceId', [sentence('s1'), sentence('s 2')]],
    ['sentences[0].voiceId', [sentence('s1', '문장.', 'v mom')]],
    ['sentences[1].sentenceId is duplicated', [sentence('s1'), sentence('s1')]],
    ['sentences[0].text', [sentence('s1', '   ')]],
    ['sentences[0].text', [sentence('s1', '가'.repeat(2001))]],
    ['sentences[0].text', [{ sentenceId: 's1', voiceId: 'v_mom', text: 5 }]],
    ['sentences[0].sentenceId', [null]],
    ['sentences[0].sentenceId', ['s1']],
  ])('rejects %s', (problem, sentences) => {
    expect(
      messageOf(() => parseCreateStoryJob(body({ sentences }), undefined)),
    ).toContain(problem);
  });

  it('accepts a sentence of exactly 2,000 characters', () => {
    const sentences = [sentence('s1', '가'.repeat(2000))];
    expect(() =>
      parseCreateStoryJob(body({ sentences }), undefined),
    ).not.toThrow();
  });

  it('rejects a story over 100,000 characters in total', () => {
    const sentences = Array.from({ length: 51 }, (_, i) =>
      sentence(`s${i}`, '가'.repeat(2000)),
    );
    expect(
      messageOf(() => parseCreateStoryJob(body({ sentences }), undefined)),
    ).toContain('100000 characters');
  });
});
