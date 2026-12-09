import { BadRequestException, Logger } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter.js';

function host(route?: string) {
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
  const request = {
    method: 'POST',
    route: route ? { path: route } : undefined,
  };
  return {
    sent,
    host: {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost,
  };
}

describe('ApiExceptionFilter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs where an unhandled error came from without anything the user sent', () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    class QueryFailedError extends Error {
      driverError = { code: '22007' };
    }
    const error = new QueryFailedError(
      'invalid input syntax for type timestamp: "secret-value-2026-W47-6"',
    );
    error.name = 'QueryFailedError';
    const { sent, host: context } = host(
      '/api/v1/families/:familyId/activities',
    );
    new ApiExceptionFilter().catch(error, context);

    expect(sent).toEqual({
      status: 500,
      body: {
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      },
    });
    expect(log).toHaveBeenCalledOnce();
    const line = String(log.mock.calls[0]![0]);
    expect(line).toContain('type=QueryFailedError');
    expect(line).toContain('code=22007');
    expect(line).toContain('route=POST /api/v1/families/:familyId/activities');
    expect(line).toMatch(/ \| at /);
    expect(line).not.toContain('secret-value');
    expect(line).not.toContain('invalid input syntax');
  });

  it('never copies an odd error name, code or route into the log', () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const error = Object.assign(new Error('boom'), {
      name: 'has spaces and\nnewlines',
      code: 'not a code!',
    });
    new ApiExceptionFilter().catch(error, host().host);
    const line = String(log.mock.calls[0]![0]);
    expect(line).toContain('type=unknown');
    expect(line).toContain('code=none');
    expect(line).toContain('route=POST unmatched');
    new ApiExceptionFilter().catch('just a string', host().host);
    expect(String(log.mock.calls[1]![0])).toContain('type=unknown');
  });

  it('answers a client error with its own code and does not log it', () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { sent, host: context } = host('/api/v1/families');
    new ApiExceptionFilter().catch(
      new BadRequestException({
        code: 'INVALID_MEDIA',
        message: 'File is required',
      }),
      context,
    );
    expect(sent).toEqual({
      status: 400,
      body: {
        statusCode: 400,
        code: 'INVALID_MEDIA',
        message: 'File is required',
      },
    });
    expect(log).not.toHaveBeenCalled();
  });
});
