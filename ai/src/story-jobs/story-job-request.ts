import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { assertId } from '../voices/voice-request.js';

/** Same limits as the backend's validateSynthesis (backend/src/ai/ai.contract.ts). */
export const MAX_SENTENCES = 500;
export const MAX_SENTENCE_LENGTH = 2000;
export const MAX_TOTAL_LENGTH = 100_000;

export interface JobSentenceInput {
  sentenceId: string;
  text: string;
  voiceId: string;
}

export interface CreateStoryJobRequest {
  familyId: string;
  storyId: string;
  idempotencyKey: string;
  sentences: JobSentenceInput[];
  fingerprint: string;
}

const invalid = (message: string) =>
  new BadRequestException({ code: 'INVALID_REQUEST', message });

/** Validates the body of POST /v1/story-jobs. */
export function parseCreateStoryJob(
  body: unknown,
  idempotencyHeader: string | undefined,
): CreateStoryJobRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid('body must be a JSON object');
  }
  const { familyId, storyId, idempotencyKey, sentences } = body as Record<
    string,
    unknown
  >;
  assertId(familyId, 'familyId');
  assertId(storyId, 'storyId');
  assertId(idempotencyKey, 'idempotencyKey');
  if (idempotencyHeader !== undefined && idempotencyHeader !== idempotencyKey) {
    throw invalid('Idempotency-Key header must match idempotencyKey');
  }
  if (
    !Array.isArray(sentences) ||
    sentences.length < 1 ||
    sentences.length > MAX_SENTENCES
  ) {
    throw invalid(`sentences must hold 1-${MAX_SENTENCES} items`);
  }

  const seen = new Set<string>();
  let totalLength = 0;
  const parsed = sentences.map((item: unknown, index): JobSentenceInput => {
    const { sentenceId, text, voiceId } = (
      typeof item === 'object' && item !== null ? item : {}
    ) as Record<string, unknown>;
    assertId(sentenceId, `sentences[${index}].sentenceId`);
    assertId(voiceId, `sentences[${index}].voiceId`);
    if (seen.has(sentenceId)) {
      throw invalid(`sentences[${index}].sentenceId is duplicated`);
    }
    seen.add(sentenceId);
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > MAX_SENTENCE_LENGTH
    ) {
      throw invalid(
        `sentences[${index}].text must be 1-${MAX_SENTENCE_LENGTH} characters`,
      );
    }
    totalLength += text.length;
    return { sentenceId, text, voiceId };
  });
  if (totalLength > MAX_TOTAL_LENGTH) {
    throw invalid(`sentences must not exceed ${MAX_TOTAL_LENGTH} characters`);
  }

  // Order matters: the same sentences in another order are a different request.
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        familyId,
        storyId,
        parsed.map((s) => [s.sentenceId, s.voiceId, s.text]),
      ]),
    )
    .digest('hex');
  return { familyId, storyId, idempotencyKey, sentences: parsed, fingerprint };
}
