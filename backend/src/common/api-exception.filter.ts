import { Catch, HttpException, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);
  catch(exception: unknown, host: ArgumentsHost): void {
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;
    const response =
      exception instanceof HttpException ? exception.getResponse() : null;
    const details =
      typeof response === 'object' && response !== null
        ? (response as { code?: unknown; message?: unknown })
        : {};
    const defaults: Record<number, string> = {
      400: 'INVALID_REQUEST',
      401: 'AUTH_REQUIRED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      413: 'PAYLOAD_TOO_LARGE',
      429: 'RATE_LIMITED',
    };
    const code =
      typeof details.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(details.code)
        ? details.code
        : (defaults[status] ?? 'INTERNAL_ERROR');
    const message =
      status >= 500
        ? 'Internal server error'
        : typeof details.message === 'string' || Array.isArray(details.message)
          ? details.message
          : typeof response === 'string'
            ? response
            : 'Request failed';
    if (status >= 500 && !(exception instanceof HttpException))
      this.logger.error(
        'Unhandled backend error; sensitive exception details suppressed',
      );
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(status)
      .json({ statusCode: status, code, message });
  }
}
