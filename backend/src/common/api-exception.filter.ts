import { Catch, HttpException, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';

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
        `Unhandled backend error; sensitive exception details suppressed. ${describe(exception, host.switchToHttp().getRequest<Request>())}`,
      );
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(status)
      .json({ statusCode: status, code, message });
  }
}

/**
 * Enough to find the failing code, and nothing a user typed. An error message
 * can quote the value that broke it (PostgreSQL does), so the message is left
 * out; the error type, the database's error class, the route pattern and the
 * call sites are not derived from input.
 */
function describe(exception: unknown, request: Request | undefined): string {
  const error = exception as
    | {
        name?: unknown;
        code?: unknown;
        driverError?: { code?: unknown };
        stack?: unknown;
      }
    | null
    | undefined;
  const safe = (value: unknown, pattern: RegExp) =>
    typeof value === 'string' && pattern.test(value) ? value : undefined;
  const route = (request?.route as { path?: unknown } | undefined)?.path;
  const frames =
    typeof error?.stack === 'string'
      ? error.stack
          .split('\n')
          .filter(
            (line) => /^\s+at /.test(line) && !line.includes('node_modules'),
          )
          .slice(0, 3)
          .map((line) => line.trim())
      : [];
  return [
    `type=${safe(error?.name, /^[A-Za-z0-9_]{1,60}$/) ?? 'unknown'}`,
    `code=${safe(error?.driverError?.code ?? error?.code, /^[A-Za-z0-9_]{1,40}$/) ?? 'none'}`,
    `route=${safe(request?.method, /^[A-Z]{1,10}$/) ?? '?'} ${safe(route, /^[\w/:.*-]{1,200}$/) ?? 'unmatched'}`,
    ...frames,
  ].join(' | ');
}
