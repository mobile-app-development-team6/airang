import { compareWithAnswer, toAnswer, validateAnswer } from './answer.js';
import type { AnswerStory, StoryMeta } from './answer.js';
import type { StorySentence } from './parser.js';

const sentence = (
  index: number,
  roleId: string,
  text: string,
  page = 0,
): StorySentence => ({ sentenceId: `s${index}`, page, roleId, text });

const base: StorySentence[] = [
  sentence(1, 'narrator', '곰이 말했어요.'),
  sentence(2, 'bear', '안녕!'),
  sentence(3, 'narrator', '토끼가 웃었어요.', 1),
];

const meta: StoryMeta = {
  storyId: 'sample',
  title: '곰과 토끼',
  description: '짧은 예시',
  source: '예시 원전',
  adaptedBy: 'AIRANG 팀',
  ageMinMonths: 24,
  ageMaxMonths: 72,
  roles: [
    { id: 'narrator', name: '이야기꾼' },
    { id: 'bear', name: '곰', aliases: ['아기 곰'] },
  ],
};

const valid = (): AnswerStory =>
  toAnswer(
    meta,
    base.map((s) => ({ ...s })),
  );

describe('toAnswer', () => {
  it('keeps the story fields and drops the aliases', () => {
    expect(valid()).toMatchObject({
      storyId: 'sample',
      title: '곰과 토끼',
      roles: [
        { roleId: 'narrator', name: '이야기꾼' },
        { roleId: 'bear', name: '곰' },
      ],
    });
    expect(JSON.stringify(valid())).not.toContain('아기 곰');
  });
});

describe('compareWithAnswer', () => {
  it('reports a full match', () => {
    expect(compareWithAnswer(base, base)).toEqual({
      total: 3,
      matched: 3,
      rate: 1,
      mismatches: [],
    });
  });

  it('reports a wrong speaker', () => {
    const parsed = base.map((s) => ({ ...s }));
    parsed[1].roleId = 'unknown';
    const result = compareWithAnswer(parsed, base);
    expect(result.matched).toBe(2);
    expect(result.rate).toBeCloseTo(2 / 3);
    expect(result.mismatches).toEqual([
      { index: 1, field: 'roleId', expected: 'bear', actual: 'unknown' },
    ]);
  });

  it('reports a wrong page and text on the same sentence once in the count', () => {
    const parsed = base.map((s) => ({ ...s }));
    parsed[2] = sentence(3, 'narrator', '토끼가 웃었어요', 0);
    const result = compareWithAnswer(parsed, base);
    expect(result.matched).toBe(2);
    expect(result.mismatches.map((m) => m.field)).toEqual(['page', 'text']);
  });

  it('counts missing and extra sentences against the rate', () => {
    expect(compareWithAnswer(base.slice(0, 2), base)).toMatchObject({
      total: 3,
      matched: 2,
      mismatches: [{ index: 2, field: 'missing' }],
    });
    expect(compareWithAnswer(base, base.slice(0, 2))).toMatchObject({
      total: 3,
      matched: 2,
      mismatches: [{ index: 2, field: 'extra' }],
    });
  });

  it('does not call two empty lists a match', () => {
    expect(compareWithAnswer([], []).rate).toBe(0);
  });
});

describe('validateAnswer', () => {
  it('accepts a well-formed answer', () => {
    expect(validateAnswer(valid())).toEqual([]);
  });

  it.each<[string, (answer: AnswerStory) => void, string]>([
    [
      'an unreviewed speaker',
      (a) => (a.sentences[1].roleId = 'unknown'),
      'not in roles',
    ],
    [
      'a duplicated sentence id',
      (a) => (a.sentences[1].sentenceId = 's1'),
      'duplicated id',
    ],
    [
      'a sentence id the backend rejects',
      (a) => (a.sentences[0].sentenceId = '문장1'),
      'not a valid id',
    ],
    [
      'an empty sentence',
      (a) => (a.sentences[0].text = ' '),
      'empty or padded',
    ],
    [
      'a sentence over 2,000 characters',
      (a) => (a.sentences[0].text = '가'.repeat(2001)),
      'too long',
    ],
    [
      'a quotation mark left in the text',
      (a) => (a.sentences[1].text = '"안녕!"'),
      'quotation mark',
    ],
    [
      'a page that skips ahead',
      (a) => (a.sentences[2].page = 3),
      'page must start at 0',
    ],
    [
      'a page that goes back',
      (a) => {
        a.sentences[1].page = 1;
        a.sentences[2].page = 0;
      },
      'page must start at 0',
    ],
    [
      'a first page that is not 0',
      (a) => a.sentences.forEach((s) => (s.page += 1)),
      'page must start at 0',
    ],
    [
      'a missing narrator',
      (a) => (a.roles = a.roles.filter((r) => r.roleId !== 'narrator')),
      'narrator role is missing',
    ],
    [
      'a role nobody speaks',
      (a) => a.roles.push({ roleId: 'fox', name: '여우' }),
      'role fox: has no sentence',
    ],
    ['a reversed age range', (a) => (a.ageMinMonths = 80), 'age range'],
    ['a missing source', (a) => (a.source = ''), 'source is empty'],
  ])('rejects %s', (_label, mutate, problem) => {
    const answer = valid();
    mutate(answer);
    expect(validateAnswer(answer).join('\n')).toContain(problem);
  });

  it('rejects more than 500 sentences', () => {
    const answer = valid();
    answer.sentences = Array.from({ length: 501 }, (_, i) =>
      sentence(i + 1, i % 2 ? 'bear' : 'narrator', '안녕.'),
    );
    expect(validateAnswer(answer)).toContain('sentence count must be 1-500');
  });
});
