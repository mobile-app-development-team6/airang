import type { AnswerStory } from './answer.js';
import type { StorySentence } from './parser.js';
import {
  MAX_PAGES,
  MAX_READING_LENGTH,
  MAX_SENTENCES_PER_PAGE,
  readingProblems,
  shelfProblems,
} from './reading-rules.js';

const line = (
  index: number,
  page: number,
  roleId: string,
  text: string,
): StorySentence => ({ sentenceId: `s${index}`, page, roleId, text });

/** Four pages, two speaking roles, the narrator first and last. */
const ready = (): AnswerStory => ({
  storyId: 'sample',
  title: '곰과 토끼',
  description: '곰과 토끼가 함께 걷는 이야기예요.',
  source: '예시 우화 「곰과 토끼」',
  adaptedBy: 'AIRANG 팀',
  ageMinMonths: 24,
  ageMaxMonths: 72,
  roles: [
    { roleId: 'narrator', name: '이야기꾼' },
    { roleId: 'bear', name: '곰' },
    { roleId: 'rabbit', name: '토끼' },
  ],
  sentences: [
    line(1, 0, 'narrator', '곰이 숲길을 걸었어요.'),
    line(2, 0, 'bear', '날씨가 참 좋다!'),
    line(3, 1, 'narrator', '토끼가 다가와 물었어요.'),
    line(4, 1, 'rabbit', '나도 같이 걸어도 될까?'),
    line(5, 2, 'bear', '그럼, 어서 와.'),
    line(6, 3, 'narrator', '둘은 나란히 걸었답니다.'),
  ],
});

const withSentence = (index: number, change: Partial<StorySentence>) => {
  const story = ready();
  story.sentences[index] = { ...story.sentences[index], ...change };
  return story;
};

describe('readingProblems', () => {
  it('accepts a story that is ready for the shelf', () => {
    expect(readingProblems(ready())).toEqual([]);
  });

  it.each([
    ['Tortoise', 'uppercase'],
    ['gold-axe', 'hyphen'],
    ['a', 'one letter'],
    ['1st', 'leading digit'],
  ])('rejects the storyId %s (%s)', (storyId) => {
    expect(readingProblems({ ...ready(), storyId })).toEqual([
      'storyId must be lowercase letters and digits',
    ]);
  });

  it.each([
    [23, 72],
    [24, 73],
    [12, 84],
  ])('rejects the age range %i-%i months', (ageMinMonths, ageMaxMonths) => {
    expect(readingProblems({ ...ready(), ageMinMonths, ageMaxMonths })).toEqual(
      ['age range must stay within 24-72 months'],
    );
  });

  it('accepts a narrower age range', () => {
    expect(
      readingProblems({ ...ready(), ageMinMonths: 48, ageMaxMonths: 60 }),
    ).toEqual([]);
  });

  it.each([
    ['곰과 토끼가 함께 걷는다.', 'another ending'],
    ['곰과 토끼가\n함께 걷는 이야기예요.', 'two lines'],
    [`${'아주 '.repeat(20)}긴 이야기예요.`, 'too long'],
    ['', 'empty'],
  ])('rejects the description %j (%s)', (description) => {
    expect(readingProblems({ ...ready(), description })).toEqual([
      'description must be one line of at most 60 characters ending with "이야기예요."',
    ]);
  });

  it.each(['이솝 우화', '「곰과 토끼」', '이솝 우화 「」', ''])(
    'rejects the source %j',
    (source) => {
      expect(readingProblems({ ...ready(), source })).toEqual([
        'source must name the original tale in 「」',
      ]);
    },
  );

  it('rejects a story with one speaking role', () => {
    const story = ready();
    story.roles = story.roles.slice(0, 2);
    expect(readingProblems(story)).toEqual(['speaking roles must be 2-3']);
  });

  it('rejects a story with four speaking roles', () => {
    const story = ready();
    story.roles.push(
      { roleId: 'fox', name: '여우' },
      { roleId: 'owl', name: '부엉이' },
    );
    expect(readingProblems(story)).toEqual(['speaking roles must be 2-3']);
  });

  it('accepts a sentence of exactly the longest length', () => {
    const text = `${'가'.repeat(MAX_READING_LENGTH - 1)}.`;
    expect(readingProblems(withSentence(1, { text }))).toEqual([]);
  });

  it('rejects a sentence one character longer', () => {
    const text = `${'가'.repeat(MAX_READING_LENGTH)}.`;
    expect(readingProblems(withSentence(1, { text }))).toEqual([
      'sentence 1 (s2): longer than 60 characters',
    ]);
  });

  it.each([
    ['사과 3개를 먹었어요.', 'digit'],
    ['곰이 OK라고 했어요.', 'Latin'],
    ['곰이 웃었어요~', 'tilde'],
    ['곰이 말했어요…', 'ellipsis character'],
    ["곰이 '안녕' 했어요.", 'single quotes'],
  ])('rejects %j as unreadable (%s)', (text) => {
    expect(readingProblems(withSentence(0, { text }))).toContain(
      'sentence 0 (s1): only Hangul, spaces and . , ? ! can be read aloud',
    );
  });

  it('rejects a sentence without an ending mark', () => {
    expect(readingProblems(withSentence(4, { text: '그럼, 어서 와' }))).toEqual(
      ['sentence 4 (s5): must end with . ? or !'],
    );
  });

  it('rejects a story with too few pages', () => {
    const story = ready();
    story.sentences = story.sentences.map((sentence) => ({
      ...sentence,
      page: Math.min(sentence.page, 2),
    }));
    expect(readingProblems(story)).toEqual(['page count must be 4-8']);
  });

  it('rejects a story with too many pages', () => {
    const story = ready();
    const last = story.sentences.pop()!;
    for (let page = 3; page <= MAX_PAGES; page += 1) {
      story.sentences.push(line(10 + page, page, 'narrator', '또 걸었어요.'));
    }
    story.sentences.push({ ...last, page: MAX_PAGES });
    expect(readingProblems(story)).toEqual(['page count must be 4-8']);
  });

  it('rejects a page that holds too many sentences', () => {
    const story = ready();
    const extra = Array.from({ length: MAX_SENTENCES_PER_PAGE - 1 }, (_, i) =>
      line(20 + i, 0, 'narrator', '곰이 걸었어요.'),
    );
    story.sentences.splice(2, 0, ...extra);
    expect(readingProblems(story)).toEqual(['page 0: more than 12 sentences']);
  });

  it('accepts a page that is exactly full', () => {
    const story = ready();
    const extra = Array.from({ length: MAX_SENTENCES_PER_PAGE - 2 }, (_, i) =>
      line(20 + i, 0, 'narrator', '곰이 걸었어요.'),
    );
    story.sentences.splice(2, 0, ...extra);
    expect(readingProblems(story)).toEqual([]);
  });

  it('rejects a story a character opens', () => {
    expect(readingProblems(withSentence(0, { roleId: 'bear' }))).toEqual([
      'the narrator must open and close the story',
    ]);
  });

  it('rejects a story a character closes', () => {
    expect(readingProblems(withSentence(5, { roleId: 'rabbit' }))).toEqual([
      'the narrator must open and close the story',
    ]);
  });

  it('reports every problem at once', () => {
    const story = withSentence(1, { text: 'Hello' });
    story.ageMinMonths = 12;
    expect(readingProblems(story)).toEqual([
      'age range must stay within 24-72 months',
      'sentence 1 (s2): only Hangul, spaces and . , ? ! can be read aloud',
      'sentence 1 (s2): must end with . ? or !',
    ]);
  });
});

describe('shelfProblems', () => {
  const other = (): AnswerStory => ({
    ...ready(),
    storyId: 'other',
    title: '여우와 두루미',
    source: '예시 우화 「여우와 두루미」',
  });

  it('accepts books that differ', () => {
    expect(shelfProblems([ready(), other()])).toEqual([]);
  });

  it('accepts an empty shelf', () => {
    expect(shelfProblems([])).toEqual([]);
  });

  it.each(['storyId', 'title', 'source'] as const)(
    'reports a %s used twice',
    (field) => {
      const twin = { ...other(), [field]: ready()[field] };
      expect(shelfProblems([ready(), twin])).toEqual([
        `${field} "${ready()[field]}" is used twice`,
      ]);
    },
  );
});
