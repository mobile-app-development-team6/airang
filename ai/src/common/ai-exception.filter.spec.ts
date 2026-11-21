import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { AiExceptionFilter, describeError } from './ai-exception.filter.js';

function run(exception: unknown) {
  const sent: { status?: number; body?: unknown } = {};
  const response = {
    status(code: number) {
      sent.status = code;
      return response;
    },
    json(body: unknown) {
      sent.body = body;
    },
  };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  new AiExceptionFilter().catch(exception, host);
  return sent;
}

describe('AiExceptionFilter', () => {
  it('keeps an explicit error code', () => {
    expect(
      run(new UnauthorizedException({ code: 'AUTH_FAILED', message: 'no' })),
    ).toEqual({
      status: 401,
      body: { statusCode: 401, code: 'AUTH_FAILED', message: 'no' },
    });
  });

  it('falls back to a code derived from the status', () => {
    expect(run(new NotFoundException('missing')).body).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'missing',
    });
    expect(run(new ConflictException()).body).toMatchObject({
      statusCode: 409,
      code: 'CONFLICT',
    });
  });

  it('ignores a malformed code', () => {
    expect(
      run(new UnauthorizedException({ code: 'not a code', message: 'no' }))
        .body,
    ).toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('keeps the message of a 5xx this service raised with a code', () => {
    expect(
      run(
        new ServiceUnavailableException({
          code: 'AUDIO_ADDRESS_NOT_USABLE',
          message: 'No sentence was made. Set AUDIO_PUBLIC_BASE_URL.',
        }),
      ),
    ).toEqual({
      status: 503,
      body: {
        statusCode: 503,
        code: 'AUDIO_ADDRESS_NOT_USABLE',
        message: 'No sentence was made. Set AUDIO_PUBLIC_BASE_URL.',
      },
    });
  });

  it('hides the message of a 5xx that carries no code of ours', () => {
    expect(
      run(new ServiceUnavailableException('upstream said something')).body,
    ).toEqual({
      statusCode: 503,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  });

  it('hides the details of an unexpected error', () => {
    const sent = run(new Error('provider said: sk-secret-value'));
    expect(sent).toEqual({
      status: 500,
      body: {
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      },
    });
    expect(JSON.stringify(sent.body)).not.toContain('sk-secret-value');
  });
});

describe('describeError', () => {
  it('says what was thrown and where, without what it said', () => {
    const text = describeError(new TypeError('provider said: sk-secret-value'));
    expect(text).toMatch(/^TypeError at .*ai-exception\.filter\.spec\.ts:\d+/);
    expect(text).not.toContain('sk-secret-value');
    expect(text).not.toContain('provider said');
  });

  it('leaves out a message that spans lines', () => {
    const text = describeError(new Error('first line\n    at secret (x:1:1)'));
    expect(text).not.toContain('secret');
    expect(text).not.toContain('first line');
  });

  it('does not trust the name of an error', () => {
    const error = new Error('quiet');
    error.name = 'sk-secret-value with spaces';
    expect(describeError(error)).toMatch(/^Error at /);
  });

  it('copes with an error that has no stack, and with a thrown value', () => {
    const bare = new RangeError('quiet');
    bare.stack = undefined;
    expect(describeError(bare)).toBe('RangeError');
    expect(describeError('sk-secret-value')).toBe('a string was thrown');
    expect(describeError(undefined)).toBe('a undefined was thrown');
  });
});
