/** Minimal PCM WAV reading and writing. Enough to measure a clip and to build test audio. */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** Bytes of sample data actually present in the buffer. */
  dataBytes: number;
  durationMs: number;
}

export class WavFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WavFormatError';
  }
}

const HEADER_BYTES = 44;
const PCM = 1;
const EXTENSIBLE = 0xfffe;

/** Reads the header of a PCM WAV. Throws WavFormatError for anything else. */
export function readWavInfo(buffer: Buffer): WavInfo {
  if (
    buffer.length < 12 ||
    buffer.toString('latin1', 0, 4) !== 'RIFF' ||
    buffer.toString('latin1', 8, 12) !== 'WAVE'
  ) {
    throw new WavFormatError('not a WAV file');
  }

  let format: Omit<WavInfo, 'dataBytes' | 'durationMs'> | null = null;
  let blockAlign = 0;
  let offset = 12;
  // Chunks may come in any order and recorders add extra ones (LIST, fact).
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('latin1', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;

    if (id === 'fmt ') {
      if (size < 16 || start + 16 > buffer.length) {
        throw new WavFormatError('format chunk is truncated');
      }
      const encoding = buffer.readUInt16LE(start);
      if (encoding !== PCM && encoding !== EXTENSIBLE) {
        throw new WavFormatError('only PCM WAV is supported');
      }
      format = {
        channels: buffer.readUInt16LE(start + 2),
        sampleRate: buffer.readUInt32LE(start + 4),
        bitsPerSample: buffer.readUInt16LE(start + 14),
      };
      blockAlign = buffer.readUInt16LE(start + 12);
    } else if (id === 'data') {
      if (!format) throw new WavFormatError('data chunk comes before format');
      if (
        format.channels < 1 ||
        format.sampleRate < 1 ||
        format.bitsPerSample < 8 ||
        blockAlign !== (format.channels * format.bitsPerSample) / 8
      ) {
        throw new WavFormatError('format chunk is inconsistent');
      }
      // A streamed recording can declare more data than was written.
      const dataBytes = Math.min(size, buffer.length - start);
      const frames = Math.floor(dataBytes / blockAlign);
      return {
        ...format,
        dataBytes,
        durationMs: Math.round((frames / format.sampleRate) * 1000),
      };
    }
    offset = start + size + (size % 2); // chunks are padded to an even size
  }
  throw new WavFormatError(
    format ? 'data chunk is missing' : 'format chunk is missing',
  );
}

/** Wraps 16-bit mono samples in a WAV container. */
export function encodeWav(samples: Int16Array, sampleRate: number): Buffer {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let index = 0; index < samples.length; index += 1) {
    pcm.writeInt16LE(samples[index], index * 2);
  }
  return pcmToWav(pcm, sampleRate);
}

/** Puts a WAV header in front of raw 16-bit little-endian mono samples. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const dataBytes = pcm.length - (pcm.length % 2);
  const buffer = Buffer.alloc(HEADER_BYTES + dataBytes);
  buffer.write('RIFF', 0, 'latin1');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'latin1');
  buffer.write('fmt ', 12, 'latin1');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(PCM, 20);
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // bytes per second
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'latin1');
  buffer.writeUInt32LE(dataBytes, 40);
  pcm.copy(buffer, HEADER_BYTES, 0, dataBytes);
  return buffer;
}

/** A quiet sine tone with short fades, as a stand-in for speech. */
export function toneWav(
  durationMs: number,
  frequencyHz: number,
  sampleRate = 16000,
): Buffer {
  const length = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  const fade = Math.min(Math.floor(length / 2), Math.round(sampleRate * 0.01));
  const samples = new Int16Array(length);
  for (let index = 0; index < length; index += 1) {
    const edge = Math.min(index, length - 1 - index);
    const gain = fade > 0 ? Math.min(1, edge / fade) : 1;
    samples[index] = Math.round(
      Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate) * 6000 * gain,
    );
  }
  return encodeWav(samples, sampleRate);
}
