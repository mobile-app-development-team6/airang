import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { keyDigest, serviceKeyProblem } from './auth/service-key.guard.js';

/**
 * A voice sample arrives as Base64 inside JSON. The backend sends at most
 * 16,777,216 characters of it, so the default 100kb limit is far too small.
 */
export const JSON_BODY_LIMIT = '18mb';
/**
 * Every other request is small. The largest, a story of 500 sentences and
 * 100,000 characters, stays under this even with every character escaped.
 */
export const SMALL_BODY_LIMIT_BYTES = 1024 * 1024;

/**
 * Answers without the body ever being kept or parsed. The body is let run
 * past first: a client that is still sending may never see an answer that
 * arrives before it has finished.
 */
function refuse(
  request: Request,
  response: Response,
  statusCode: number,
  code: string,
  message: string,
): void {
  let answered = false;
  const answer = () => {
    if (answered || response.headersSent) return;
    answered = true;
    response.status(statusCode).json({ statusCode, code, message });
  };
  request.once('end', answer);
  request.once('error', answer);
  request.resume();
}

/**
 * Runs before any body is read. The body parser comes before the guards, so
 * without this a caller with no key could make the service take in and parse
 * 18 MB at a time, on a host with 512 MB.
 *
 * No route that takes a body is public, so a request with a body needs the key
 * here already. The guard still checks every request afterwards.
 */
export function beforeBody(expectedKey: Buffer) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const length = request.headers['content-length'];
    const hasBody =
      request.headers['transfer-encoding'] !== undefined ||
      (length !== undefined && length !== '0');
    if (!hasBody) {
      next();
      return;
    }
    const problem = serviceKeyProblem(
      request.headers.authorization,
      expectedKey,
    );
    if (problem) {
      refuse(request, response, 401, problem.code, problem.message);
      return;
    }
    // The backend sends plain JSON. A packed body could unfold to any size.
    const encoding = request.headers['content-encoding'];
    if (encoding !== undefined && encoding !== 'identity') {
      refuse(
        request,
        response,
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Compressed request bodies are not accepted',
      );
      return;
    }
    const path = request.path.replace(/\/+$/, '');
    const isSample = request.method === 'POST' && path === '/v1/voices';
    if (
      !isSample &&
      !(Number(length) >= 0 && Number(length) <= SMALL_BODY_LIMIT_BYTES)
    ) {
      // Also a body that does not say its length: only a voice sample is big
      // enough to be worth sending in pieces.
      refuse(
        request,
        response,
        413,
        'PAYLOAD_TOO_LARGE',
        'Request body is too large',
      );
      return;
    }
    next();
  };
}

/** Shared by main.ts and the e2e tests so both run the same HTTP setup. */
export function configureApp(app: NestExpressApplication): void {
  // The backend's AI_BASE_URL ends with /v1/.
  app.setGlobalPrefix('v1');
  app.disable('x-powered-by');
  app.use(
    beforeBody(
      keyDigest(app.get(ConfigService).getOrThrow<string>('AI_SERVICE_KEY')),
    ),
  );
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT, inflate: false });
}
