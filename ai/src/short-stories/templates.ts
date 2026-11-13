import { asTopic } from './korean.js';
import {
  countCharacters,
  MAX_SENTENCE_LENGTH,
  nameInStory,
  titleInStory,
} from './story-facts.js';
import type { Reaction, StoryFacts } from './story-facts.js';

type ReactionKey = 'good' | 'ok' | 'bad';
type CategoryKey = 'mind' | 'body' | 'making' | 'common';

const REACTION_KEYS: Record<Reaction, ReactionKey> = {
  즐거워요: 'good',
  괜찮아요: 'ok',
  아쉬워요: 'bad',
};

/** The play categories of the backend catalogue (details.category). */
const CATEGORY_KEYS: Record<string, CategoryKey> = {
  마음: 'mind',
  몸짓: 'body',
  만들기: 'making',
};

/** How the first sentence ends: what the child did today. */
const OPENINGS: Record<ReactionKey, string> = {
  good: '했어요.',
  ok: '해 보았어요.',
  bad: '해 보았어요.',
};

/**
 * The second and third sentences. Written by hand and fixed, so they are safe
 * to show without any check. The last one always invites the child to play
 * again tomorrow, also after a play that did not go well.
 */
const ENDINGS: Record<ReactionKey, Record<CategoryKey, [string, string]>> = {
  good: {
    mind: ['서로 마음을 나누며 활짝 웃었어요.', '내일도 함께 놀아요.'],
    body: ['온몸을 움직이며 신나게 웃었어요.', '내일 또 신나게 놀아요.'],
    making: ['작은 손으로 멋진 것을 만들었어요.', '내일은 또 무엇을 만들까요?'],
    common: ['깔깔 웃으며 즐거운 시간을 보냈어요.', '내일 또 함께 놀아요.'],
  },
  ok: {
    mind: ['천천히 마음을 이야기해 보았어요.', '내일 또 함께 해 봐요.'],
    body: ['몸을 움직이며 조금씩 익숙해졌어요.', '내일은 더 신나게 놀아요.'],
    making: ['하나씩 천천히 만들어 보았어요.', '내일 또 같이 만들어 봐요.'],
    common: ['조금 낯설었지만 끝까지 해냈어요.', '내일 한 번 더 해 봐요.'],
  },
  bad: {
    mind: ['오늘은 마음이 조금 쉬고 싶었어요.', '내일은 더 편안하게 놀아요.'],
    body: [
      '오늘은 몸이 조금 쉬고 싶었어요.',
      '내일은 다른 놀이로 신나게 놀아요.',
    ],
    making: ['생각처럼 되지 않아도 괜찮아요.', '내일 다시 함께 만들어 봐요.'],
    common: [
      '조금 아쉬웠지만 함께라서 좋았어요.',
      '내일은 다른 놀이를 해 봐요.',
    ],
  },
};

export const TEMPLATE_IDS: string[] = Object.entries(ENDINGS).flatMap(
  ([reaction, categories]) =>
    Object.keys(categories).map((category) => `${reaction}-${category}`),
);

export interface TemplateStory {
  templateId: string;
  sentences: string[];
}

/** "종이컵 탑 쌓기" → "종이컵 탑 쌓기 놀이". Always ends in "놀이", so "를" follows. */
function playPhrase(title: string | null): string {
  if (!title) return '놀이';
  return title.endsWith('놀이') ? title : `${title} 놀이`;
}

/**
 * The story used when the writer is off, late, or wrong. The same facts always
 * give the same story. The parent's line is not used: only fixed words, the
 * child's name, and the play title reach the screen.
 */
export function templateStory(facts: StoryFacts): TemplateStory {
  const reaction = REACTION_KEYS[facts.reaction];
  const category = CATEGORY_KEYS[facts.category ?? ''] ?? 'common';
  const subject = asTopic(nameInStory(facts.childName));
  const opening = (play: string) =>
    `${subject} 오늘 ${play}를 ${OPENINGS[reaction]}`;

  let first = opening(playPhrase(titleInStory(facts.playTitle)));
  // A long title would push the sentence past the limit; the story still works without it.
  if (countCharacters(first) > MAX_SENTENCE_LENGTH) {
    first = opening(playPhrase(null));
  }
  return {
    templateId: `${reaction}-${category}`,
    sentences: [first, ...ENDINGS[reaction][category]],
  };
}
