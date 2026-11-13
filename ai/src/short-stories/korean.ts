const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
/** Each syllable block has 28 possible endings; the first means "no final consonant". */
const FINALS = 28;

/** Digits read aloud in Korean: 영 일 이 삼 사 오 육 칠 팔 구. */
const DIGIT_ENDS_IN_CONSONANT = '1101001110';

/**
 * Whether the word ends in a final consonant (받침), which decides the form
 * of the particle that follows. Latin letters are treated as ending in a
 * vowel: their Korean reading cannot be known from the spelling.
 */
export function endsInConsonant(word: string): boolean {
  const last = word.trim().at(-1);
  if (!last) return false;
  const code = last.charCodeAt(0);
  if (code >= HANGUL_FIRST && code <= HANGUL_LAST) {
    return (code - HANGUL_FIRST) % FINALS !== 0;
  }
  if (last >= '0' && last <= '9') {
    return DIGIT_ENDS_IN_CONSONANT[Number(last)] === '1';
  }
  return false;
}

/** "지훈" → "지훈은", "지우" → "지우는". */
export function asTopic(word: string): string {
  return `${word}${endsInConsonant(word) ? '은' : '는'}`;
}
