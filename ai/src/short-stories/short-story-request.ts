import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { assertId } from '../voices/voice-request.js';
import { countCharacters, REACTIONS } from './story-facts.js';
import type { Reaction, StoryFacts } from './story-facts.js';

/** Same limits as the backend's child nickname, activity title, and memo. */
export const MAX_CHILD_NAME_LENGTH = 40;
export const MAX_PLAY_TITLE_LENGTH = 120;
export const MAX_MEMO_LENGTH = 200;
export const MAX_CATEGORY_LENGTH = 40;
export const MAX_AGE_MONTHS = 216;

export interface CreateShortStoryRequest {
  familyId: string;
  idempotencyKey: string;
  facts: StoryFacts;
  fingerprint: string;
}

const invalid = (message: string) =>
  new BadRequestException({ code: 'INVALID_REQUEST', message });

const CONTROL = /\p{Cc}/u;

/** A trimmed, single-line string within the limit. Messages never echo the value. */
function text(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string') {
    throw invalid(`${name} must be 1-${max} characters`);
  }
  const trimmed = value.trim();
  if (!trimmed || countCharacters(trimmed) > max || CONTROL.test(trimmed)) {
    throw invalid(`${name} must be 1-${max} characters on one line`);
  }
  return trimmed;
}

/** Validates the body of POST /v1/short-stories. */
export function parseCreateShortStory(
  body: unknown,
  idempotencyHeader: string | undefined,
): CreateShortStoryRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid('body must be a JSON object');
  }
  const input = body as Record<string, unknown>;
  const { familyId, idempotencyKey, ageMonths, reaction } = input;
  assertId(familyId, 'familyId');
  assertId(idempotencyKey, 'idempotencyKey');
  if (idempotencyHeader !== undefined && idempotencyHeader !== idempotencyKey) {
    throw invalid('Idempotency-Key header must match idempotencyKey');
  }

  const childName = text(input.childName, 'childName', MAX_CHILD_NAME_LENGTH);
  const playTitle = text(input.playTitle, 'playTitle', MAX_PLAY_TITLE_LENGTH);
  if (
    typeof ageMonths !== 'number' ||
    !Number.isInteger(ageMonths) ||
    ageMonths < 0 ||
    ageMonths > MAX_AGE_MONTHS
  ) {
    throw invalid(`ageMonths must be an integer from 0 to ${MAX_AGE_MONTHS}`);
  }
  if (!REACTIONS.includes(reaction as Reaction)) {
    throw invalid(`reaction must be one of ${REACTIONS.join(', ')}`);
  }
  const category =
    input.category === undefined || input.category === null
      ? null
      : text(input.category, 'category', MAX_CATEGORY_LENGTH);

  // The memo is optional in the app, so an empty one means "none".
  let memo: string | null = null;
  if (input.memo !== undefined && input.memo !== null) {
    if (
      typeof input.memo !== 'string' ||
      countCharacters(input.memo) > MAX_MEMO_LENGTH
    ) {
      throw invalid(`memo must be at most ${MAX_MEMO_LENGTH} characters`);
    }
    memo = input.memo.trim() || null;
  }

  const facts: StoryFacts = {
    childName,
    ageMonths,
    playTitle,
    category,
    reaction: reaction as Reaction,
    memo,
  };
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        familyId,
        childName,
        ageMonths,
        playTitle,
        category,
        reaction,
        memo,
      ]),
    )
    .digest('hex');
  return { familyId, idempotencyKey, facts, fingerprint };
}

/** Validates DELETE /v1/short-stories/:requestKey. */
export function parseDeleteShortStory(
  requestKey: unknown,
  body: unknown,
): { familyId: string; requestKey: string } {
  assertId(requestKey, 'requestKey');
  const familyId =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).familyId
      : undefined;
  assertId(familyId, 'familyId');
  return { familyId, requestKey };
}
