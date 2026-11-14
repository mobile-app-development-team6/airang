import { NARRATOR_ROLE } from './parser.js';
import type { AnswerStory } from './answer.js';

/**
 * What a story needs before it goes on the shelf, on top of the backend
 * contract that validateAnswer checks. These are our own choices for a book a
 * family reads aloud to a 2-6 year old, so they live apart from the contract.
 */

// The app is for children from 2 to 6.
export const SHELF_AGE_MIN_MONTHS = 24;
export const SHELF_AGE_MAX_MONTHS = 72;
export const MIN_PAGES = 4;
export const MAX_PAGES = 8;
// More than this on one page is too long to stay on one picture.
export const MAX_SENTENCES_PER_PAGE = 12;
// Longer than this is hard to read aloud in one breath.
export const MAX_READING_LENGTH = 60;
// The narrator and each speaking role get a family member's voice.
export const MIN_SPEAKING_ROLES = 2;
export const MAX_SPEAKING_ROLES = 3;
export const MAX_DESCRIPTION_LENGTH = 60;

// Hangul and plain punctuation only. Digits, Latin letters and symbols are read
// differently from one voice provider to the next ("3" as 삼 or 셋).
const READABLE = /^[가-힣 .,?!]+$/;
const ENDS_A_SENTENCE = /[.?!]$/;
// 이솝 우화 「토끼와 거북이」
const SOURCE = /^\S.*「[^「」]+」$/;
const STORY_ID = /^[a-z][a-z0-9]{1,31}$/;

/** Returns what keeps one story off the shelf. An empty list means it is ready. */
export function readingProblems(answer: AnswerStory): string[] {
  const problems: string[] = [];
  if (!STORY_ID.test(answer.storyId)) {
    problems.push('storyId must be lowercase letters and digits');
  }
  if (
    answer.ageMinMonths < SHELF_AGE_MIN_MONTHS ||
    answer.ageMaxMonths > SHELF_AGE_MAX_MONTHS
  ) {
    problems.push(
      `age range must stay within ${SHELF_AGE_MIN_MONTHS}-${SHELF_AGE_MAX_MONTHS} months`,
    );
  }
  const description = answer.description ?? '';
  if (
    !description.endsWith('이야기예요.') ||
    description.length > MAX_DESCRIPTION_LENGTH ||
    description.includes('\n')
  ) {
    problems.push(
      `description must be one line of at most ${MAX_DESCRIPTION_LENGTH} characters ending with "이야기예요."`,
    );
  }
  if (!SOURCE.test(answer.source ?? '')) {
    problems.push('source must name the original tale in 「」');
  }

  const speaking = (answer.roles ?? []).filter(
    (role) => role.roleId !== NARRATOR_ROLE,
  ).length;
  if (speaking < MIN_SPEAKING_ROLES || speaking > MAX_SPEAKING_ROLES) {
    problems.push(
      `speaking roles must be ${MIN_SPEAKING_ROLES}-${MAX_SPEAKING_ROLES}`,
    );
  }

  const sentences = answer.sentences ?? [];
  const perPage = new Map<number, number>();
  sentences.forEach((sentence, index) => {
    const label = `sentence ${index} (${sentence.sentenceId})`;
    perPage.set(sentence.page, (perPage.get(sentence.page) ?? 0) + 1);
    if (sentence.text.length > MAX_READING_LENGTH) {
      problems.push(`${label}: longer than ${MAX_READING_LENGTH} characters`);
    }
    if (!READABLE.test(sentence.text)) {
      problems.push(
        `${label}: only Hangul, spaces and . , ? ! can be read aloud`,
      );
    }
    if (!ENDS_A_SENTENCE.test(sentence.text)) {
      problems.push(`${label}: must end with . ? or !`);
    }
  });
  if (perPage.size < MIN_PAGES || perPage.size > MAX_PAGES) {
    problems.push(`page count must be ${MIN_PAGES}-${MAX_PAGES}`);
  }
  for (const [page, count] of perPage) {
    if (count > MAX_SENTENCES_PER_PAGE) {
      problems.push(
        `page ${page}: more than ${MAX_SENTENCES_PER_PAGE} sentences`,
      );
    }
  }
  if (
    sentences.length > 0 &&
    (sentences[0].roleId !== NARRATOR_ROLE ||
      sentences[sentences.length - 1].roleId !== NARRATOR_ROLE)
  ) {
    problems.push('the narrator must open and close the story');
  }
  return problems;
}

/** Returns what is wrong across the whole shelf: two books a reader could not tell apart. */
export function shelfProblems(answers: AnswerStory[]): string[] {
  const problems: string[] = [];
  for (const field of ['storyId', 'title', 'source'] as const) {
    const seen = new Set<string>();
    for (const answer of answers) {
      const value = answer[field];
      if (seen.has(value)) problems.push(`${field} "${value}" is used twice`);
      seen.add(value);
    }
  }
  return problems;
}
