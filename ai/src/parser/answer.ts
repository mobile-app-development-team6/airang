import { NARRATOR_ROLE } from './parser.js';
import type { RoleEntry, StorySentence } from './parser.js';

/** `<storyId>.meta.json`: what a person writes next to the story text. */
export interface StoryMeta {
  storyId: string;
  title: string;
  description: string;
  /** The original tale this was adapted from. */
  source: string;
  adaptedBy: string;
  ageMinMonths: number;
  ageMaxMonths: number;
  roles: RoleEntry[];
}

/** `<storyId>.json`: the reviewed result that the app and the backend seed use. */
export interface AnswerStory extends Omit<StoryMeta, 'roles'> {
  roles: Array<{ roleId: string; name: string }>;
  sentences: StorySentence[];
}

export interface Mismatch {
  index: number;
  field: 'missing' | 'extra' | 'page' | 'roleId' | 'text';
  expected?: string | number;
  actual?: string | number;
}

export interface Comparison {
  total: number;
  matched: number;
  /** 0..1 */
  rate: number;
  mismatches: Mismatch[];
}

// Limits of the backend AI contract (backend/src/ai/ai.contract.ts).
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_SENTENCES = 500;
const MAX_SENTENCE_LENGTH = 2000;
const MAX_TOTAL_LENGTH = 100000;

export function toAnswer(
  meta: StoryMeta,
  sentences: StorySentence[],
): AnswerStory {
  const { roles, ...rest } = meta;
  return {
    ...rest,
    roles: roles.map((role) => ({ roleId: role.id, name: role.name })),
    sentences,
  };
}

/** Compares position by position. sentenceId is derived from the position, so it is not compared. */
export function compareWithAnswer(
  parsed: StorySentence[],
  answer: StorySentence[],
): Comparison {
  const total = Math.max(parsed.length, answer.length);
  const mismatches: Mismatch[] = [];
  let matched = 0;
  for (let index = 0; index < total; index += 1) {
    const actual = parsed[index];
    const expected = answer[index];
    if (!actual) {
      mismatches.push({ index, field: 'missing', expected: expected.text });
      continue;
    }
    if (!expected) {
      mismatches.push({ index, field: 'extra', actual: actual.text });
      continue;
    }
    const before = mismatches.length;
    for (const field of ['page', 'roleId', 'text'] as const) {
      if (actual[field] !== expected[field]) {
        mismatches.push({
          index,
          field,
          expected: expected[field],
          actual: actual[field],
        });
      }
    }
    if (mismatches.length === before) matched += 1;
  }
  return {
    total,
    matched,
    rate: total === 0 ? 0 : matched / total,
    mismatches,
  };
}

/** Returns what is wrong with an answer file. An empty list means it can be used. */
export function validateAnswer(answer: AnswerStory): string[] {
  const problems: string[] = [];
  if (!ID_PATTERN.test(answer.storyId))
    problems.push('storyId is not a valid id');
  if (!answer.title?.trim()) problems.push('title is empty');
  if (!answer.source?.trim()) problems.push('source is empty');
  if (
    !Number.isInteger(answer.ageMinMonths) ||
    !Number.isInteger(answer.ageMaxMonths) ||
    answer.ageMinMonths < 0 ||
    answer.ageMinMonths > answer.ageMaxMonths
  ) {
    problems.push('age range is invalid');
  }

  const roleIds = new Set<string>();
  for (const role of answer.roles ?? []) {
    if (!ID_PATTERN.test(role.roleId)) {
      problems.push(`role ${role.roleId}: not a valid id`);
    }
    if (roleIds.has(role.roleId))
      problems.push(`role ${role.roleId}: duplicated`);
    if (!role.name?.trim()) problems.push(`role ${role.roleId}: name is empty`);
    roleIds.add(role.roleId);
  }
  if (!roleIds.has(NARRATOR_ROLE)) problems.push('narrator role is missing');

  const sentences = answer.sentences ?? [];
  if (sentences.length < 1 || sentences.length > MAX_SENTENCES) {
    problems.push(`sentence count must be 1-${MAX_SENTENCES}`);
  }
  const sentenceIds = new Set<string>();
  const usedRoles = new Set<string>();
  let totalLength = 0;
  let lastPage = 0;
  sentences.forEach((sentence, index) => {
    const label = `sentence ${index} (${sentence.sentenceId})`;
    if (!ID_PATTERN.test(sentence.sentenceId))
      problems.push(`${label}: not a valid id`);
    if (sentenceIds.has(sentence.sentenceId))
      problems.push(`${label}: duplicated id`);
    sentenceIds.add(sentence.sentenceId);

    // "unknown" is never listed in roles, so an unreviewed speaker fails here.
    if (!roleIds.has(sentence.roleId)) {
      problems.push(`${label}: role "${sentence.roleId}" is not in roles`);
    }
    usedRoles.add(sentence.roleId);

    const text = sentence.text ?? '';
    if (!text.trim() || text !== text.trim()) {
      problems.push(`${label}: text is empty or padded`);
    }
    if (text.length > MAX_SENTENCE_LENGTH)
      problems.push(`${label}: text is too long`);
    if (/["“”\n]/.test(text)) {
      problems.push(`${label}: text contains a quotation mark or line break`);
    }
    totalLength += text.length;

    const expectedFirst = index === 0 && sentence.page !== 0;
    const jumps = sentence.page < lastPage || sentence.page > lastPage + 1;
    if (!Number.isInteger(sentence.page) || expectedFirst || jumps) {
      problems.push(`${label}: page must start at 0 and grow one at a time`);
    }
    lastPage = sentence.page;
  });
  if (totalLength > MAX_TOTAL_LENGTH) problems.push('story text is too long');
  for (const roleId of roleIds) {
    if (!usedRoles.has(roleId))
      problems.push(`role ${roleId}: has no sentence`);
  }
  return problems;
}
