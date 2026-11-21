import { applyDecorators, BadRequestException } from '@nestjs/common';
import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import { IsDateString, Matches } from 'class-validator';

/**
 * An instant as the app sends it: a full date-time with an explicit offset,
 * in the years 1900–2099. `IsDateString` alone also accepts ISO week dates
 * (`2026-W47-6`) and years the database or `Date` cannot hold, which passed
 * validation and then failed as a 500. Without an offset the server would
 * read the value in its own zone, nine hours off for a Korean wall clock.
 */
export const IsTimestamp = () =>
  applyDecorators(
    Matches(
      /^(19|20)\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/,
      {
        message:
          '$property must be a date-time with an offset, like 2026-11-22T09:30:00+09:00',
      },
    ),
    IsDateString({ strict: true }),
  );

/** A calendar day, `YYYY-MM-DD`, in the years 1900–2099. */
export const IsCalendarDate = () =>
  applyDecorators(
    Matches(/^(19|20)\d{2}-\d{2}-\d{2}$/, {
      message: '$property must be a date like 2026-11-22',
    }),
    IsDateString({ strict: true }),
  );

/** Tab, line feed and carriage return are ordinary text; the other control characters are not. */
function hasControlCharacter(text: string) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 ? code !== 9 && code !== 10 && code !== 13 : code === 127)
      return true;
  }
  return false;
}
function unsafe(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return hasControlCharacter(value);
  if (!value || typeof value !== 'object' || depth > 8) return false;
  if (Array.isArray(value))
    return value.some((item) => unsafe(item, depth + 1));
  // Parsed JSON and query strings only. Uploaded files are not text.
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.entries(value).some(
    ([key, item]) => hasControlCharacter(key) || unsafe(item, depth + 1),
  );
}

/**
 * PostgreSQL cannot store a NUL character, so text carrying one passed every
 * length check and then failed as a 500. No form in the app produces control
 * characters, so they are refused in every body, query and path value.
 */
export class ControlCharacterPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata) {
    if (['body', 'query', 'param'].includes(metadata.type) && unsafe(value))
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'Control characters are not allowed in text',
      });
    return value;
  }
}
