import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ControlCharacterPipe } from './validators.js';

describe('ControlCharacterPipe', () => {
  const pipe = new ControlCharacterPipe();
  const body = { type: 'body' } as const;

  it('refuses control characters anywhere in a parsed body, query or path value', () => {
    for (const value of [
      'a\u0000b',
      { name: 'bell\u0007' },
      { list: ['fine', { deep: 'escape\u001b' }] },
      { 'key\u0000': 'fine' },
      Object.assign(Object.create(null) as object, { q: 'delete\u007f' }),
    ])
      expect(() => pipe.transform(value, body)).toThrow(BadRequestException);
    expect(() => pipe.transform('a\u0000', { type: 'query' })).toThrow(
      BadRequestException,
    );
    expect(() => pipe.transform('a\u0000', { type: 'param' })).toThrow(
      BadRequestException,
    );
  });

  it('keeps ordinary text, line breaks and values that are not text', () => {
    const text = {
      memo: '첫 줄\n둘째 줄\t끝\r\n',
      emoji: '👨‍👩‍👧',
      n: 1,
      flag: true,
    };
    expect(pipe.transform(text, body)).toBe(text);
    expect(pipe.transform(undefined, body)).toBeUndefined();
    expect(pipe.transform(null, body)).toBeNull();
  });

  it('does not read uploaded files or decorator values as text', () => {
    const file = {
      buffer: Buffer.from([0, 1, 2]),
      originalname: 'a\u0000.wav',
    };
    expect(pipe.transform(file, { type: 'custom' })).toBe(file);
    const upload = { file: Buffer.from([0, 0, 0]) };
    expect(pipe.transform(upload, body)).toBe(upload);
  });
});
