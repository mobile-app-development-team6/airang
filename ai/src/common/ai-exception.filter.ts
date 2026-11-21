import { Catch, HttpException, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

const DEFAULT_CODES: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'AUTH_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'RATE_LIMITED',
};

/** Shapes every error as `{statusCode, code, message}`, like the backend API. */
@Catch()
export class AiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const isHttp = exception instanceof HttpException;
    const status = isHttp ? exception.getStatus() : 500;
    const response = isHttp ? exception.getResponse() : null;
    const details =
      typeof response === 'object' && response !== null
        ? (response as { code?: unknown; message?: unknown })
        : {};

    const code =
      typeof details.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(details.code)
        ? details.code
        : (DEFAULT_CODES[status] ?? 'INTERNAL_ERROR');
    // A 5xx we raised ourselves with a code says what the operator has to fix.
    // Any other 5xx may carry details that must not leave the service.
    const ours = typeof details.code === 'string' && code === details.code;
    const message =
      status >= 500 && !ours
        ? 'Internal server error'
        : typeof details.message === 'string' || Array.isArray(details.message)
          ? details.message
          : typeof response === 'string'
            ? response
            : 'Request failed';

    // Unexpected errors may carry provider responses or keys, so only the fact is logged.
    if (!isHttp) {
      this.logger.error('Unhandled AI service error; details suppressed');
    }

    host
      .switchToHttp()
      .getResponse<Response>()
      .status(status)
      .json({ statusCode: status, code, message });
  }
}
