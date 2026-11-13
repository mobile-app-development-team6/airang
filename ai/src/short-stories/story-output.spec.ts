import { countCharacters } from './story-facts.js';
import { cleanStoryText, readStory } from './story-output.js';
import type { OutputProblem } from './story-output.js';

const GOOD = [
  '지우는 오늘 종이컵으로 높은 탑을 쌓았어요.',
  '탑이 와르르 무너져도 깔깔 웃었어요.',
  '내일 또 같이 쌓아 봐요!',
];
const context = { name: '지우', title: '종이컵 탑 쌓기' };

const problemOf = (
  raw: string,
  given: { name: string; title: string | null } = context,
): OutputProblem | null => {
  const reading = readStory(raw, given);
  return reading.ok ? null : reading.problem;
};
const withLine = (index: number, line: string) =>
  GOOD.map((sentence, i) => (i === index ? line : sentence)).join('\n');

describe('cleanStoryText', () => {
  it('reads one sentence per line', () => {
    expect(cleanStoryText(GOOD.join('\n'))).toEqual(GOOD);
  });

  it('reads sentences written on one line', () => {
    expect(cleanStoryText(GOOD.join(' '))).toEqual(GOOD);
  });

  it('drops numbers, bullets, quotation marks, emoji, and markdown', () => {
    const raw = [
      '1. **지우는 오늘 종이컵으로 높은 탑을 쌓았어요.** 🎉',
      '2) “탑이 와르르 무너져도 깔깔 웃었어요.”',
      '- 내일 또 같이 쌓아 봐요! 👍🏽',
    ].join('\r\n');
    expect(cleanStoryText(raw)).toEqual(GOOD);
  });

  it('ignores empty lines and adds a missing full stop', () => {
    expect(
      cleanStoryText('\n지우는 놀았어요\n\n   \n내일 또 놀아요\n'),
    ).toEqual(['지우는 놀았어요.', '내일 또 놀아요.']);
  });

  it('collapses spaces inside a sentence', () => {
    expect(cleanStoryText('지우는   오늘\t놀았어요.')).toEqual([
      '지우는 오늘 놀았어요.',
    ]);
  });

  it('returns nothing for an answer without words', () => {
    expect(cleanStoryText('')).toEqual([]);
    expect(cleanStoryText('... !!! 🎉')).toEqual([]);
  });
});

describe('readStory', () => {
  it('accepts three short story sentences', () => {
    expect(readStory(GOOD.join('\n'), context)).toEqual({
      ok: true,
      sentences: GOOD,
    });
  });

  it('accepts an answer that only needed cleaning', () => {
    const raw = `1. "${GOOD[0]}" 😀\n2. ${GOOD[1]}\n3. ${GOOD[2]}`;
    expect(readStory(raw, context)).toEqual({ ok: true, sentences: GOOD });
  });

  it.each([
    ['two sentences', GOOD.slice(0, 2).join('\n')],
    ['four sentences', [...GOOD, '내일 또 만나요.'].join('\n')],
    ['nothing', ''],
    ['a refusal in one line', '죄송하지만 그 요청은 도와드릴 수 없어요.'],
  ])('refuses %s', (_label, raw) => {
    expect(problemOf(raw)).toBe('SENTENCE_COUNT');
  });

  it('allows a sentence of exactly 40 characters and refuses 41', () => {
    const sentence = (filler: number) => `지우는 ${'가'.repeat(filler)}요.`;
    expect(countCharacters(sentence(34))).toBe(40);
    expect(problemOf(withLine(0, sentence(34)))).toBeNull();
    expect(problemOf(withLine(0, sentence(35)))).toBe('TOO_LONG');
  });

  it.each([
    ['http://example.test/a 에서 놀았어요.'],
    ['www.example.test 에서 놀았어요.'],
    ['example.com 에서 놀았어요.'],
  ])('refuses a link: %s', (line) => {
    expect(problemOf(withLine(1, line))).toBe('HAS_LINK');
  });

  it.each([
    ['English', 'Jiwoo played with cups today.'],
    ['mixed English', '지우는 happy 하게 웃었어요.'],
    ['chat letters', '지우는 ㅋㅋㅋ 웃었어요.'],
    ['brackets', '지우는 {규칙} 웃었어요.'],
  ])('refuses %s', (_label, line) => {
    expect(problemOf(withLine(1, line))).toBe('NOT_KOREAN');
  });

  it('allows the letters of the name and the title themselves', () => {
    const story = [
      'Mia는 오늘 ABC 블록 놀이를 했어요.',
      '블록을 높이 쌓고 활짝 웃었어요.',
      '내일 또 같이 놀아요.',
    ].join('\n');
    expect(problemOf(story, { name: 'Mia', title: 'ABC 블록' })).toBeNull();
    expect(problemOf(story, { name: 'Mia', title: null })).toBe('NOT_KOREAN');
  });

  it.each([
    ['plain form', '지우는 높은 탑을 쌓았다.'],
    ['formal form', '지우는 높은 탑을 쌓았습니다.'],
    ['trailing words', '지우는 탑을 쌓았어요, 정말로.'],
  ])('refuses a sentence in %s', (_label, line) => {
    expect(problemOf(withLine(0, line))).toBe('NOT_STORY_STYLE');
  });

  it('refuses a story that never names the child', () => {
    expect(problemOf(withLine(0, '아이는 오늘 높은 탑을 쌓았어요.'))).toBe(
      'NAME_MISSING',
    );
    expect(problemOf(GOOD.join('\n'), { name: '서연', title: null })).toBe(
      'NAME_MISSING',
    );
  });

  it('refuses a story that does not end with an invitation', () => {
    expect(problemOf(withLine(2, '정말 즐거운 하루였어요.'))).toBe(
      'NO_INVITATION',
    );
  });

  it.each(['다음에 또 놀아요.', '내일 만나요.', '다시 쌓아 봐요.'])(
    'accepts the invitation "%s"',
    (line) => {
      expect(problemOf(withLine(2, line))).toBeNull();
    },
  );

  it.each([
    '무서운 괴물이 나타났어요.',
    '탑이 무너져서 엉엉 울었어요.',
    '아빠한테 혼났어요.',
  ])('refuses the unsuitable line "%s"', (line) => {
    expect(problemOf(withLine(1, line))).toBe('UNSUITABLE_WORD');
  });
});
