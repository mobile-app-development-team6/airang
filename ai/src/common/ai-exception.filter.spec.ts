import {
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { AiExceptionFilter } from './ai-exception.filter.js';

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
