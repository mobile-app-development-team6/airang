import { asTopic, endsInConsonant } from './korean.js';

describe('endsInConsonant', () => {
  it.each([
    ['지훈', true],
    ['서연', true],
    ['콩콩', true],
    ['지우', false],
    ['하나', false],
    ['우리 아이', false],
    ['종이컵 탑 쌓기 놀이', false],
  ])('reads the last syllable of %s', (word, expected) => {
    expect(endsInConsonant(word)).toBe(expected);
  });

  it.each([
    ['콩1', true],
    ['콩2', false],
    ['콩3', true],
    ['콩6', true],
    ['콩9', false],
    ['콩0', true],
  ])('reads the digit at the end of %s as it is spoken', (word, expected) => {
    expect(endsInConsonant(word)).toBe(expected);
  });

  it('treats a Latin ending as a vowel and ignores spaces around the word', () => {
    expect(endsInConsonant('Mia')).toBe(false);
    expect(endsInConsonant('Tom')).toBe(false);
    expect(endsInConsonant(' 지훈 ')).toBe(true);
    expect(endsInConsonant('')).toBe(false);
  });
});

describe('asTopic', () => {
  it('chooses 은 after a final consonant and 는 otherwise', () => {
    expect(asTopic('지훈')).toBe('지훈은');
    expect(asTopic('지우')).toBe('지우는');
    expect(asTopic('우리 아이')).toBe('우리 아이는');
    expect(asTopic('Mia')).toBe('Mia는');
  });
});
