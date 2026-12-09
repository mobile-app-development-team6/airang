import type { NextFunction, Request, Response } from 'express';

/**
 * Headers every response carries. The API returns JSON and private files that
 * no page should frame or sniff into another type. HSTS is sent only where the
 * service is actually served over HTTPS; a local HTTP server must not pin it.
 */
export function securityHeaders(secure: boolean) {
  return (_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (secure)
      response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  };
}
