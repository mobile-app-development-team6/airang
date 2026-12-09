/** Same values as the backend's activity reaction (backend/src/activities/activities.dto.ts). */
export const REACTIONS = ['즐거워요', '괜찮아요', '아쉬워요'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** What one play record tells us. Nothing else is given to the writer. */
export interface StoryFacts {
  childName: string;
  ageMonths: number;
  playTitle: string;
  category: string | null;
  reaction: Reaction;
  memo: string | null;
}

export const SENTENCE_COUNT = 3;
export const MAX_SENTENCE_LENGTH = 40;

/** A longer name would not leave room for a sentence of 40 characters. */
export const MAX_NAME_IN_STORY = 10;
export const FALLBACK_NAME = '우리 아이';

const PLAIN_NAME = /^[가-힣A-Za-z0-9]+(?: [가-힣A-Za-z0-9]+)*$/;

/**
 * How the story calls the child. A name that is too long, or that holds
 * anything but letters and digits, is replaced so that it can neither break
 * the length limit nor carry instructions into the prompt.
 */
export function nameInStory(childName: string): string {
  const name = childName.trim();
  return countCharacters(name) <= MAX_NAME_IN_STORY && PLAIN_NAME.test(name)
    ? name
    : FALLBACK_NAME;
}

const PLAIN_TITLE = /^[가-힣A-Za-z0-9 ,·~-]+$/;

/** The play title as it may appear inside a sentence, or null when it should not. */
export function titleInStory(playTitle: string): string | null {
  const title = playTitle.trim().replace(/\s+/g, ' ');
  return PLAIN_TITLE.test(title) ? title : null;
}

/** Characters as a reader counts them, not UTF-16 units. */
export function countCharacters(text: string): number {
  return [...text].length;
}
