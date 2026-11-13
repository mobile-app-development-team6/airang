import { readdirSync, readFileSync } from 'node:fs';
import type { AnswerStory, StoryMeta } from './answer.js';

// ai/seed/stories, from both src/parser and dist/parser.
const SEED_DIR = new URL('../../seed/stories/', import.meta.url);

const read = (name: string) => readFileSync(new URL(name, SEED_DIR), 'utf8');

/** Every story that has a source text, in a stable order. */
export function listStoryIds(): string[] {
  return readdirSync(SEED_DIR)
    .filter((name) => name.endsWith('.txt'))
    .map((name) => name.slice(0, -'.txt'.length))
    .sort();
}

export const loadText = (storyId: string) => read(`${storyId}.txt`);

export const loadMeta = (storyId: string) =>
  JSON.parse(read(`${storyId}.meta.json`)) as StoryMeta;

export const loadAnswer = (storyId: string) =>
  JSON.parse(read(`${storyId}.json`)) as AnswerStory;
