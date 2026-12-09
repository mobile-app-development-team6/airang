import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
const invalid = () =>
  new BadRequestException({
    code: 'INVALID_MEDIA',
    message: 'Unsupported or malformed image/audio file',
  });
function cleanWav(buffer: Buffer, purpose: string): Buffer {
  if (
    buffer.length < 44 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WAVE' ||
    buffer.readUInt32LE(4) + 8 !== buffer.length
  )
    throw invalid();
  let position = 12,
    format: Buffer | undefined,
    data: Buffer | undefined;
  while (position + 8 <= buffer.length) {
    const name = buffer.toString('ascii', position, position + 4);
    const length = buffer.readUInt32LE(position + 4);
    const end = position + 8 + length;
    if (end > buffer.length) throw invalid();
    if (name === 'fmt ') {
      if (format || length < 16) throw invalid();
      format = buffer.subarray(position + 8, position + 24);
    }
    if (name === 'data') {
      if (data) throw invalid();
      data = buffer.subarray(position + 8, end);
    }
    position = end + (length % 2);
  }
  if (
    position !== buffer.length ||
    !format ||
    !data ||
    format.readUInt16LE(0) !== 1 ||
    format.readUInt16LE(2) !== 1 ||
    format.readUInt16LE(14) !== 16 ||
    format.readUInt16LE(12) !== 2
  )
    throw invalid();
  const rate = format.readUInt32LE(4),
    byteRate = format.readUInt32LE(8);
  if (
    ![16000, 22050, 24000, 44100, 48000].includes(rate) ||
    byteRate !== rate * 2 ||
    data.length % 2 !== 0 ||
    data.length < byteRate ||
    data.length > byteRate * 120
  )
    throw invalid();
  if (purpose === 'voice' && data.length < byteRate * 60)
    throw new BadRequestException({
      code: 'SAMPLE_TOO_SHORT',
      message: 'Voice enrollment sample must be at least 60 seconds',
    });
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  format.copy(header, 20);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
export async function sanitizeMedia(
  buffer: Buffer,
  mime: string,
  purpose: string,
): Promise<{
  buffer: Buffer;
  contentType: string;
  extension: '.webp' | '.wav';
}> {
  if (!buffer.length || buffer.length > 12 * 1024 * 1024) throw invalid();
  if (purpose !== 'image') {
    if (!['audio/wav', 'audio/x-wav', 'audio/wave'].includes(mime))
      throw invalid();
    return {
      buffer: cleanWav(buffer, purpose),
      contentType: 'audio/wav',
      extension: '.wav',
    };
  }
  if (buffer.length > 10 * 1024 * 1024) throw invalid();
  try {
    const image = sharp(buffer, {
      limitInputPixels: 20000000,
      failOn: 'error',
      animated: false,
    });
    const metadata = await image.metadata();
    const expected: Record<string, string> = {
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
    };
    if (
      !metadata.format ||
      expected[metadata.format] !== mime ||
      (metadata.pages ?? 1) > 1
    )
      throw invalid();
    const cleaned = await image
      .rotate()
      .resize({
        width: 2048,
        height: 2048,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer();
    return { buffer: cleaned, contentType: 'image/webp', extension: '.webp' };
  } catch {
    throw invalid();
  }
}
