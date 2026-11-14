import {
  findSpeaker,
  parseStory,
  StoryParseError,
  UNKNOWN_ROLE,
} from './parser.js';
import type { RoleEntry } from './parser.js';

const roles: RoleEntry[] = [
  { id: 'narrator', name: '이야기꾼' },
  { id: 'rabbit', name: '토끼', aliases: ['아기 토끼'] },
  { id: 'bear', name: '곰' },
  { id: 'sister', name: '누이' },
];

const parse = (text: string) => parseStory(text, roles);
const texts = (text: string) => parse(text).sentences.map((s) => s.text);
/** Only the dialogue, as "roleId:text". */
const spoken = (text: string) =>
  parse(text)
    .sentences.filter((s) => s.roleId !== 'narrator')
    .map((s) => `${s.roleId}:${s.text}`);

describe('pages', () => {
  it('numbers pages from 0 at each --- line', () => {
    const { sentences } = parse('하나.\n---\n둘.\n  ---  \n셋.');
    expect(sentences.map((s) => [s.page, s.text])).toEqual([
      [0, '하나.'],
      [1, '둘.'],
      [2, '셋.'],
    ]);
  });

  it('allows a separator after the last page', () => {
    expect(parse('하나.\n---\n둘.\n---\n').sentences).toHaveLength(2);
  });

  it('rejects an empty page and says which one', () => {
    expect(() => parse('하나.\n---\n---\n셋.')).toThrow(StoryParseError);
    expect(() => parse('하나.\n---\n---\n셋.')).toThrow('page 1');
    expect(() => parse('   ')).toThrow('page 0');
  });

  it('does not treat dashes inside a line as a separator', () => {
    expect(texts('곰이 --- 하고 웃었어요.')).toEqual([
      '곰이 --- 하고 웃었어요.',
    ]);
  });
});

describe('sentences', () => {
  it('splits narration at . ? !', () => {
    expect(texts('해가 떴어요. 정말일까요? 와! 신난다!!')).toEqual([
      '해가 떴어요.',
      '정말일까요?',
      '와!',
      '신난다!!',
    ]);
  });

  it('treats a line break as the end of a sentence', () => {
    expect(texts('옛날 옛날에\n곰이 살았어요.')).toEqual([
      '옛날 옛날에',
      '곰이 살았어요.',
    ]);
  });

  it('keeps a decimal number together', () => {
    expect(texts('곰은 3.5킬로미터를 걸었어요. 힘들었어요.')).toEqual([
      '곰은 3.5킬로미터를 걸었어요.',
      '힘들었어요.',
    ]);
  });

  it('does not split at an ellipsis', () => {
    expect(texts('그런데... 곰이 나타났어요. 그리고… 웃었어요.')).toEqual([
      '그런데... 곰이 나타났어요.',
      '그리고… 웃었어요.',
    ]);
  });

  it('collapses extra whitespace and accepts Windows line endings', () => {
    expect(texts('곰이   살았어요.\r\n토끼도\t살았어요.\r\n')).toEqual([
      '곰이 살았어요.',
      '토끼도 살았어요.',
    ]);
  });

  it('gives sequential ids', () => {
    expect(
      parse('하나. 둘.\n---\n셋.').sentences.map((s) => s.sentenceId),
    ).toEqual(['s1', 's2', 's3']);
  });
});

describe('dialogue', () => {
  it('takes the text inside quotes without the quotes', () => {
    expect(spoken('곰이 말했어요. "안녕!"')).toEqual(['bear:안녕!']);
  });

  it('accepts curly quotes', () => {
    expect(spoken('곰이 말했어요. “안녕!”')).toEqual(['bear:안녕!']);
  });

  it('keeps one quote as one utterance', () => {
    expect(spoken('곰이 말했어요. "좋아. 같이 가자! 어서."')).toEqual([
      'bear:좋아. 같이 가자! 어서.',
    ]);
  });

  it('splits a sentence that mixes narration and a quote at the quote', () => {
    expect(
      parse('곰이 "같이 가자!" 하고 말했어요.').sentences.map((s) => [
        s.roleId,
        s.text,
      ]),
    ).toEqual([
      ['narrator', '곰이'],
      ['bear', '같이 가자!'],
      ['narrator', '하고 말했어요.'],
    ]);
  });

  it('rejects an unclosed quote and says which page', () => {
    expect(() => parse('하나.\n---\n곰이 말했어요. "안녕!')).toThrow(
      'page 1: quotation mark is not closed',
    );
  });

  it('rejects an empty quote', () => {
    expect(() => parse('곰이 말했어요. " "')).toThrow('quotation is empty');
  });
});

describe('findSpeaker', () => {
  const speaker = (sentence: string) => findSpeaker(sentence, roles);

  it('finds the subject of a speech verb', () => {
    expect(speaker('토끼가 말했어요.')).toBe('rabbit');
    expect(speaker('곰이 큰 소리로 외쳤어요.')).toBe('bear');
    expect(speaker('곰은 작게 속삭였어요.')).toBe('bear');
  });

  it('needs a speech verb', () => {
    expect(speaker('토끼가 달려갔어요.')).toBeNull();
  });

  it('maps an alias to its role, longest alias first', () => {
    expect(speaker('아기 토끼가 물었어요.')).toBe('rabbit');
  });

  it('ignores a name that is not the subject', () => {
    expect(speaker('토끼가 곰에게 말했어요.')).toBe('rabbit');
    expect(speaker('토끼가 곰이랑 말했어요.')).toBe('rabbit');
    expect(speaker('곰에게 말했어요.')).toBeNull();
  });

  it('picks the subject closest to the verb', () => {
    expect(speaker('토끼가 웃자 곰이 말했어요.')).toBe('bear');
  });

  it('does not match a name inside a longer word', () => {
    expect(speaker('오누이가 말했어요.')).toBeNull();
    expect(speaker('누이가 말했어요.')).toBe('sister');
  });

  it('never returns the narrator', () => {
    expect(speaker('이야기꾼이 말했어요.')).toBeNull();
  });
});

describe('speaker of a quote', () => {
  it('uses the sentence before the quote', () => {
    expect(spoken('토끼가 물었어요. "어디 가니?"')).toEqual([
      'rabbit:어디 가니?',
    ]);
  });

  it('uses the sentence after the quote', () => {
    expect(spoken('"어디 가니?" 토끼가 물었어요.')).toEqual([
      'rabbit:어디 가니?',
    ]);
  });

  it('prefers a 라고/하고 clause right after the quote', () => {
    expect(
      spoken('곰이 말했어요. "가자." "싫어."라고 토끼가 대답했어요.'),
    ).toEqual(['bear:가자.', 'rabbit:싫어.']);
    expect(spoken('"좋아!" 하고 곰이 외쳤어요.')).toEqual(['bear:좋아!']);
  });

  it('does not reuse a trailing clause for the next quote', () => {
    expect(
      spoken('"어디 가니?" 토끼가 물었어요. "산에 가." 곰이 대답했어요.'),
    ).toEqual(['rabbit:어디 가니?', 'bear:산에 가.']);
  });

  it('reads leading clauses in a row', () => {
    expect(
      spoken('토끼가 물었어요. "어디 가니?" 곰이 대답했어요. "산에 가."'),
    ).toEqual(['rabbit:어디 가니?', 'bear:산에 가.']);
  });

  it('alternates two speakers when nothing names them', () => {
    expect(
      spoken(
        '토끼가 물었어요. "어디 가니?" "산에 가." 곰이 대답했어요. "같이 가도 돼?" "그럼!"',
      ),
    ).toEqual([
      'rabbit:어디 가니?',
      'bear:산에 가.',
      'rabbit:같이 가도 돼?',
      'bear:그럼!',
    ]);
  });

  it('still alternates across one sentence of narration', () => {
    expect(
      spoken(
        '토끼가 물었어요. "어디 가니?" "산에 가." 곰이 대답했어요. 바람이 불었어요. "같이 가자."',
      ),
    ).toEqual(['rabbit:어디 가니?', 'bear:산에 가.', 'rabbit:같이 가자.']);
  });

  it('stops alternating once the scene moves on', () => {
    const result = parse(
      '토끼가 물었어요. "어디 가니?" "산에 가." 곰이 대답했어요. 밤이 되었어요. 별이 떴어요. "잘 자."',
    );
    expect(result.sentences.at(-1)).toMatchObject({
      roleId: UNKNOWN_ROLE,
      text: '잘 자.',
    });
    expect(result.unresolved).toEqual(['s7']);
  });

  it('leaves the speaker unknown rather than guessing', () => {
    const result = parse('"누구세요?"');
    expect(result.sentences[0].roleId).toBe(UNKNOWN_ROLE);
    expect(result.unresolved).toEqual(['s1']);
  });

  it('does not take the speaker from the first sentence of the next page', () => {
    expect(
      spoken(
        '곰이 물었어요. "어디 가니?" "숲에 가." 토끼가 대답했어요. "나도 갈래."\n---\n토끼가 말했어요. "좋아!"',
      ),
    ).toEqual([
      'bear:어디 가니?',
      'rabbit:숲에 가.',
      'bear:나도 갈래.',
      'rabbit:좋아!',
    ]);
  });

  it('leaves a quote that ends a page unknown when only the next page names someone', () => {
    const result = parse('"누구세요?"\n---\n곰이 물었어요.');
    expect(result.sentences[0].roleId).toBe(UNKNOWN_ROLE);
  });

  it('still reads a leading clause that ends the page before', () => {
    expect(spoken('곰이 말했어요.\n---\n"가자."')).toEqual(['bear:가자.']);
  });

  it('does not alternate when only one speaker is known', () => {
    expect(spoken('곰이 말했어요. "가자." "어디로?"')).toEqual([
      'bear:가자.',
      `${UNKNOWN_ROLE}:어디로?`,
    ]);
  });
});

describe('parseStory', () => {
  it('requires a narrator role', () => {
    expect(() => parseStory('하나.', [{ id: 'bear', name: '곰' }])).toThrow(
      'narrator',
    );
  });

  it('gives the same result for the same input', () => {
    const text =
      '토끼가 물었어요. "어디 가니?"\n---\n"산에 가." 곰이 대답했어요.';
    expect(parse(text)).toEqual(parse(text));
  });
});
