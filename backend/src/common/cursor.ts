import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';
export function encodeCursor(time: Date | string, id: string): string {
  return Buffer.from(
    JSON.stringify({ time: new Date(time).toISOString(), id }),
  ).toString('base64url');
}
export function decodeCursor(cursor: string): { time: string; id: string } {
  try {
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(cursor)) throw new Error();
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    if (Buffer.from(text).toString('base64url') !== cursor) throw new Error();
    const value = JSON.parse(text) as { time: string; id: string };
    if (
      !value ||
      Object.keys(value).length !== 2 ||
      !isUUID(value.id) ||
      new Date(value.time).toISOString() !== value.time
    )
      throw new Error();
    return value;
  } catch {
    throw new BadRequestException({
      code: 'INVALID_CURSOR',
      message: 'Invalid pagination cursor',
    });
  }
}
