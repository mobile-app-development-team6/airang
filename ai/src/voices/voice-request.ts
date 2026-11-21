import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

/** Same limits as the backend's validateVoiceRequest (backend/src/ai/ai.contract.ts). */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BASE64_LENGTH = 16_777_216;
const MIN_SAMPLE_BYTES = 44;
const MAX_SAMPLE_BYTES = 12 * 1024 * 1024;

export interface RegisterVoiceRequest {
  familyId: string;
  sampleMediaId: string;
  idempotencyKey: string;
  sample: Buffer;
  fingerprint: string;
}

const invalid = (message: string) =>
  new BadRequestException({ code: 'INVALID_REQUEST', message });

export function assertId(
  value: unknown,
  name: string,
): asserts value is string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw invalid(`${name} must be 1-128 letters, digits, _ or -`);
  }
}

const sha256 = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');

const BASE64_BODY = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * True for the one way to write some bytes in Base64: whole groups of four,
 * padded with "=", and no bits left over in the last group. It says the same
 * as encoding the bytes again and comparing, without building a second copy of
 * a text that can be sixteen million characters long.
 */
export function isCanonicalBase64(value: string): boolean {
  if (value.length % 4 !== 0 || !BASE64_BODY.test(value)) return false;
  if (value.endsWith('==')) return 'AQgw'.includes(value.at(-3) ?? '');
  if (value.endsWith('=')) {
    return 'AEIMQUYcgkosw048'.includes(value.at(-2) ?? '');
  }
  return true;
}

/** Validates the body of POST /v1/voices. Error messages never include the sample. */
export function parseRegisterVoice(
  body: unknown,
  idempotencyHeader: string | undefined,
): RegisterVoiceRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid('body must be a JSON object');
  }
  const {
    familyId,
    sampleMediaId,
    idempotencyKey,
    sampleBase64,
    sampleContentType,
  } = body as Record<string, unknown>;
  assertId(familyId, 'familyId');
  assertId(sampleMediaId, 'sampleMediaId');
  assertId(idempotencyKey, 'idempotencyKey');
  if (idempotencyHeader !== undefined && idempotencyHeader !== idempotencyKey) {
    throw invalid('Idempotency-Key header must match idempotencyKey');
  }
  if (sampleContentType !== 'audio/wav') {
    throw invalid('sampleContentType must be audio/wav');
  }
  if (typeof sampleBase64 !== 'string' || !sampleBase64) {
    throw invalid('sampleBase64 is required');
  }
  if (sampleBase64.length > MAX_BASE64_LENGTH) {
    throw invalid('sampleBase64 is too large');
  }
  const sample = isCanonicalBase64(sampleBase64)
    ? Buffer.from(sampleBase64, 'base64')
    : null;
  if (
    !sample ||
    sample.length < MIN_SAMPLE_BYTES ||
    sample.length > MAX_SAMPLE_BYTES
  ) {
    throw invalid(
      'sampleBase64 must be canonical Base64 of 44 bytes to 12 MiB',
    );
  }
  return {
    familyId,
    sampleMediaId,
    idempotencyKey,
    sample,
    fingerprint: sha256(`${familyId}\n${sampleMediaId}\n${sha256(sample)}`),
  };
}

/** Validates DELETE /v1/voice-registrations/:requestKey. */
export function parseCancelRegistration(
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
