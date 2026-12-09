import { BadRequestException } from '@nestjs/common';
import { toneWav } from '../audio/wav.js';
import {
  assertId,
  isCanonicalBase64,
  parseCancelRegistration,
  parseRegisterVoice,
} from './voice-request.js';

const sample = toneWav(1000, 200);
const body = (overrides: Record<string, unknown> = {}) => ({
  familyId: 'family-1',
  sampleMediaId: 'media-1',
  idempotencyKey: 'key-1',
  sampleBase64: sample.toString('base64'),
  sampleContentType: 'audio/wav',
  ...overrides,
});

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as {
      code: string;
      message: string;
    };
    expect(response.code).toBe('INVALID_REQUEST');
    return response.message;
  }
  throw new Error('expected the request to be rejected');
}

describe('parseRegisterVoice', () => {
  it('decodes the sample and keeps the ids', () => {
    const request = parseRegisterVoice(body(), 'key-1');
    expect(request).toMatchObject({
      familyId: 'family-1',
      sampleMediaId: 'media-1',
      idempotencyKey: 'key-1',
    });
    expect(request.sample.equals(sample)).toBe(true);
  });

  it('accepts a request without the header', () => {
    expect(parseRegisterVoice(body(), undefined).idempotencyKey).toBe('key-1');
  });

  it('gives the same fingerprint for the same request', () => {
    expect(parseRegisterVoice(body(), undefined).fingerprint).toBe(
      parseRegisterVoice(body(), undefined).fingerprint,
    );
  });

  it.each([
    ['sample', { sampleBase64: toneWav(1000, 300).toString('base64') }],
    ['family', { familyId: 'family-2' }],
    ['media id', { sampleMediaId: 'media-2' }],
  ])('changes the fingerprint when the %s changes', (_label, overrides) => {
    expect(parseRegisterVoice(body(overrides), undefined).fingerprint).not.toBe(
      parseRegisterVoice(body(), undefined).fingerprint,
    );
  });

  it('does not let the key itself change the fingerprint', () => {
    expect(
      parseRegisterVoice(body({ idempotencyKey: 'key-2' }), undefined)
        .fingerprint,
    ).toBe(parseRegisterVoice(body(), undefined).fingerprint);
  });

  it.each([
    ['a string body', 'hello'],
    ['null', null],
    ['an array', [body()]],
  ])('rejects %s', (_label, value) => {
    expect(messageOf(() => parseRegisterVoice(value, undefined))).toContain(
      'JSON object',
    );
  });

  it.each([
    ['familyId', { familyId: 'family 1' }],
    ['familyId', { familyId: undefined }],
    ['sampleMediaId', { sampleMediaId: '../media' }],
    ['idempotencyKey', { idempotencyKey: 'k'.repeat(129) }],
    ['idempotencyKey', { idempotencyKey: 7 }],
  ])('rejects a bad %s', (name, overrides) => {
    expect(
      messageOf(() => parseRegisterVoice(body(overrides), undefined)),
    ).toContain(name);
  });

  it('rejects a header that names another key', () => {
    expect(messageOf(() => parseRegisterVoice(body(), 'key-2'))).toContain(
      'Idempotency-Key',
    );
  });

  it('rejects other content types', () => {
    expect(
      messageOf(() =>
        parseRegisterVoice(
          body({ sampleContentType: 'audio/mpeg' }),
          undefined,
        ),
      ),
    ).toContain('audio/wav');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a string', 123],
  ])('rejects a %s sample', (_label, sampleBase64) => {
    expect(
      messageOf(() => parseRegisterVoice(body({ sampleBase64 }), undefined)),
    ).toContain('sampleBase64 is required');
  });

  it('rejects Base64 that is not canonical', () => {
    const padded = `${sample.toString('base64')}\n`;
    expect(
      messageOf(() =>
        parseRegisterVoice(body({ sampleBase64: padded }), undefined),
      ),
    ).toContain('canonical Base64');
  });

  it('rejects a sample smaller than a WAV header', () => {
    const tiny = Buffer.alloc(43).toString('base64');
    expect(
      messageOf(() =>
        parseRegisterVoice(body({ sampleBase64: tiny }), undefined),
      ),
    ).toContain('44 bytes');
  });

  it('rejects a sample string over the contract limit without decoding it', () => {
    const huge = 'A'.repeat(16_777_217);
    expect(
      messageOf(() =>
        parseRegisterVoice(body({ sampleBase64: huge }), undefined),
      ),
    ).toContain('too large');
  });

  it('never repeats the sample in an error', () => {
    const secret = Buffer.from('private-recording-bytes').toString('base64');
    expect(
      messageOf(() =>
        parseRegisterVoice(body({ sampleBase64: secret }), undefined),
      ),
    ).not.toContain(secret);
  });
});

describe('parseCancelRegistration', () => {
  it('returns the key and the family', () => {
    expect(parseCancelRegistration('key-1', { familyId: 'family-1' })).toEqual({
      familyId: 'family-1',
      requestKey: 'key-1',
    });
  });

  it.each([
    ['requestKey', 'key 1', { familyId: 'family-1' }],
    ['familyId', 'key-1', {}],
    ['familyId', 'key-1', undefined],
    ['familyId', 'key-1', { familyId: 'a/b' }],
  ])('rejects a bad %s', (name, key, cancelBody) => {
    expect(messageOf(() => parseCancelRegistration(key, cancelBody))).toContain(
      name,
    );
  });
});

describe('assertId', () => {
  it.each(['a', 'A_b-9', 'x'.repeat(128), 'v_0123456789abcdef'])(
    'accepts %s',
    (value) => {
      expect(() => assertId(value, 'id')).not.toThrow();
    },
  );

  it.each(['', 'x'.repeat(129), 'a b', 'a.b', '한글', null, 5])(
    'rejects %j',
    (value) => {
      expect(() => assertId(value, 'id')).toThrow(BadRequestException);
    },
  );
});

describe('isCanonicalBase64', () => {
  it.each([1, 2, 3, 4, 5, 44, 45, 46, 1000, 1001, 1002])(
    'agrees with encoding %i bytes again',
    (length) => {
      const bytes = Buffer.alloc(length, 0);
      for (let index = 0; index < length; index += 1) {
        bytes[index] = (index * 37 + 201) % 256;
      }
      const text = bytes.toString('base64');
      expect(isCanonicalBase64(text)).toBe(true);
      expect(Buffer.from(text, 'base64').equals(bytes)).toBe(true);
    },
  );

  it.each([
    ['missing padding', 'QQ'],
    ['a length that is not a multiple of four', 'QUJDR'],
    ['a line break inside', 'QUJD\nRA=='],
    ['a space at the end', 'QUJD '],
    ['the url alphabet', 'QUJ-'],
    ['padding in the middle', 'QQ==QUJD'],
    ['three padding characters', 'Q==='],
    ['bits left over before ==', 'QR=='],
    ['bits left over before =', 'QUJ='],
  ])('refuses %s', (_label, text) => {
    expect(isCanonicalBase64(text)).toBe(false);
    // What the old check compared: the text against its own bytes written again.
    expect(Buffer.from(text, 'base64').toString('base64')).not.toBe(text);
  });
});
