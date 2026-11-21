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

/**
 * What kind of error it was and where it was thrown. Its message is left out:
 * an unexpected error may carry a provider's answer, a key, or a sentence.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return `a ${typeof error} was thrown`;
  const name = /^[A-Za-z0-9_]{1,60}$/.test(error.name) ? error.name : 'Error';
  // A stack opens with the message, and a message can hold lines that look
  // like the frames after it. Only what follows the message is read.
  const stack = typeof error.stack === 'string' ? error.stack : '';
  const message = typeof error.message === 'string' ? error.message : '';
  const messageAt = message ? stack.indexOf(message) : 0;
  const frames = (messageAt < 0 ? '' : stack.slice(messageAt + message.length))
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 3)
    .map((line) => line.trim().replace(/^at /, ''));
  return frames.length ? `${name} at ${frames.join(' < ')}` : name;
}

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

    if (!isHttp) {
      this.logger.error(
        `Unhandled AI service error: ${describeError(exception)}`,
      );
    }

    host
      .switchToHttp()
      .getResponse<Response>()
      .status(status)
      .json({ statusCode: status, code, message });
  }
}
