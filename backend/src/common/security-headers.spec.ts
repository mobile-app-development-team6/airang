import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { securityHeaders } from './security-headers.js';

function run(secure: boolean) {
  const headers: Record<string, string> = {};
  const next = vi.fn();
  securityHeaders(secure)(
    {} as Request,
    {
      setHeader: (name: string, value: string) => {
        headers[name] = value;
      },
    } as unknown as Response,
    next,
  );
  expect(next).toHaveBeenCalledOnce();
  return headers;
}

describe('securityHeaders', () => {
  it('forbids framing and type sniffing on every response', () => {
    expect(run(false)).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
  });
  it('adds HSTS only where the service is served over HTTPS', () => {
    expect(run(true)['Strict-Transport-Security']).toBe('max-age=31536000');
    expect(run(false)['Strict-Transport-Security']).toBeUndefined();
  });
});
