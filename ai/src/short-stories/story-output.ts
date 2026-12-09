import {
  countCharacters,
  MAX_SENTENCE_LENGTH,
  SENTENCE_COUNT,
} from './story-facts.js';

export type OutputProblem =
  | 'HAS_LINK'
  | 'SENTENCE_COUNT'
  | 'TOO_LONG'
  | 'NOT_KOREAN'
  | 'NOT_STORY_STYLE'
  | 'NAME_MISSING'
  | 'NO_INVITATION'
  | 'UNSUITABLE_WORD';

export type StoryReading =
  { ok: true; sentences: string[] } | { ok: false; problem: OutputProblem };

const LINK = /(?:https?:\/\/|www\.)\S|[a-z0-9-]+\.(?:com|net|org|kr|io|ai)\b/i;
const EMOJI =
  /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|[\u{1F3FB}-\u{1F3FF}]|\u{FE0F}|\u{200D}|\u{20E3}/gu;
const QUOTES = /["'`“”‘’「」『』«»]/g;
const MARKDOWN = /[*_#]/g;
const LIST_MARKER = /^\s*(?:[-•–]|\d{1,2}[.)])\s+/;
const CONTROL = /\p{Cc}/gu;
const SENTENCE = /[^.!?…]+[.!?…]*/g;
const HAS_WORD = /[\p{L}\p{N}]/u;
const ENDS_WITH_MARK = /[.!?…]$/;

/** What a sentence may hold once the child's name and the play title are set aside. */
const KOREAN_ONLY = /^[가-힣0-9 .,!?~…·-]*$/;
const HAS_HANGUL = /[가-힣]/;
/** The polite story ending: "했어요.", "놀아요!", "만들까요?". */
const STORY_STYLE = /요[.!?]$/;
const INVITATION = ['내일', '다음', '또', '다시'];

/**
 * A short word list, not a safety system: it only catches the plainly scary,
 * sad, or unkind. A false alarm costs nothing, because the template is used instead.
 */
const UNSUITABLE = [
  '죽었',
  '죽어',
  '죽을',
  '죽이',
  '죽인',
  '귀신',
  '괴물',
  '유령',
  '무서',
  '무섭',
  '때렸',
  '때리',
  '피가',
  '울었',
  '슬펐',
  '슬퍼',
  '혼났',
  '혼내',
  '바보',
  '멍청',
  '미워',
];

/**
 * Splits what the writer returned into sentences, dropping what is harmless
 * to drop: emoji, quotation marks, list numbers, markdown.
 */
export function cleanStoryText(raw: string): string[] {
  return raw
    .normalize('NFC')
    .split(/\r?\n/)
    .flatMap((line) => {
      const text = line
        .replace(LIST_MARKER, '')
        .replace(EMOJI, '')
        .replace(QUOTES, '')
        .replace(MARKDOWN, '')
        .replace(CONTROL, ' ');
      return text.match(SENTENCE) ?? [];
    })
    .map((piece) => piece.replace(/\s+/g, ' ').trim())
    .filter((piece) => HAS_WORD.test(piece))
    .map((piece) => (ENDS_WITH_MARK.test(piece) ? piece : `${piece}.`));
}

/**
 * Decides whether the writer's answer can be shown to a child. Nothing is
 * repaired beyond the cleaning above: an answer that breaks a rule is refused
 * as a whole and the template is used.
 */
export function readStory(
  raw: string,
  context: { name: string; title: string | null },
): StoryReading {
  const problem = (value: OutputProblem): StoryReading => ({
    ok: false,
    problem: value,
  });
  // A link has no place in a bedtime story; removing it would leave a broken sentence.
  if (LINK.test(raw)) return problem('HAS_LINK');

  const sentences = cleanStoryText(raw);
  if (sentences.length !== SENTENCE_COUNT) return problem('SENTENCE_COUNT');
  if (sentences.some((s) => countCharacters(s) > MAX_SENTENCE_LENGTH)) {
    return problem('TOO_LONG');
  }

  const given = [context.name, context.title].filter((value): value is string =>
    Boolean(value),
  );
  const withoutGiven = (sentence: string) =>
    given.reduce((text, value) => text.replaceAll(value, ''), sentence);
  if (
    sentences.some(
      (s) => !HAS_HANGUL.test(s) || !KOREAN_ONLY.test(withoutGiven(s)),
    )
  ) {
    return problem('NOT_KOREAN');
  }
  if (sentences.some((s) => !STORY_STYLE.test(s))) {
    return problem('NOT_STORY_STYLE');
  }
  if (!sentences.some((s) => s.includes(context.name))) {
    return problem('NAME_MISSING');
  }
  const last = sentences[SENTENCE_COUNT - 1];
  if (!INVITATION.some((word) => last.includes(word))) {
    return problem('NO_INVITATION');
  }
  const whole = sentences.join(' ');
  if (UNSUITABLE.some((word) => whole.includes(word))) {
    return problem('UNSUITABLE_WORD');
  }
  return { ok: true, sentences };
}
