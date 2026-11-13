import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Public, ServiceKeyGuard } from './service-key.guard.js';

const KEY = 'unit-test-key-0001';

class Sample {
  @Public()
  open() {}
  closed() {}
}

@Public()
class OpenSample {
  anything() {}
}

function guard() {
  const config = { getOrThrow: () => KEY } as unknown as ConfigService;
  return new ServiceKeyGuard(new Reflector(), config);
}

function context(
  authorization?: string,
  handler: () => void = Sample.prototype.closed,
  controller: new () => unknown = Sample,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({ headers: { authorization } }),
    }),
  } as unknown as ExecutionContext;
}

function codeOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(UnauthorizedException);
    return ((error as UnauthorizedException).getResponse() as { code: string })
      .code;
  }
  throw new Error('expected the guard to reject');
}

describe('ServiceKeyGuard', () => {
  it('accepts the configured key', () => {
    expect(guard().canActivate(context(`Bearer ${KEY}`))).toBe(true);
  });

  it.each([undefined, '', KEY, `Basic ${KEY}`, `bearer ${KEY}`])(
    'asks for a key when the header is %j',
    (header) => {
      expect(codeOf(() => guard().canActivate(context(header)))).toBe(
        'AUTH_REQUIRED',
      );
    },
  );

  it.each([
    ['same length', 'unit-test-key-0002'],
    ['shorter', 'unit-test-key'],
    ['longer', `${KEY}-extra`],
    ['empty', ''],
    ['trailing space', `${KEY} `],
  ])('rejects a wrong key (%s)', (_label, key) => {
    expect(codeOf(() => guard().canActivate(context(`Bearer ${key}`)))).toBe(
      'AUTH_FAILED',
    );
  });

  it('lets a @Public() handler through without a key', () => {
    expect(guard().canActivate(context(undefined, Sample.prototype.open))).toBe(
      true,
    );
  });

  it('lets every handler of a @Public() controller through', () => {
    expect(
      guard().canActivate(
        context(undefined, OpenSample.prototype.anything, OpenSample),
      ),
    ).toBe(true);
  });
});
