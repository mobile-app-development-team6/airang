import {
  encodeWav,
  pcmToWav,
  readWavInfo,
  toneWav,
  WavFormatError,
} from './wav.js';

/** Inserts an extra chunk between the format and data chunks, as recorders do. */
function withExtraChunk(wav: Buffer, id: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 'latin1');
  header.writeUInt32LE(body.length, 4);
  const padding = Buffer.alloc(body.length % 2);
  const result = Buffer.concat([
    wav.subarray(0, 36),
    header,
    body,
    padding,
    wav.subarray(36),
  ]);
  result.writeUInt32LE(result.length - 8, 4);
  return result;
}

describe('encodeWav / readWavInfo', () => {
  it('round-trips format and length', () => {
    const wav = encodeWav(new Int16Array(16000), 16000);
    expect(wav).toHaveLength(44 + 32000);
    expect(readWavInfo(wav)).toEqual({
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      dataBytes: 32000,
      durationMs: 1000,
    });
  });

  it('measures other sample rates', () => {
    expect(
      readWavInfo(encodeWav(new Int16Array(66150), 44100)).durationMs,
    ).toBe(1500);
  });

  it('keeps the sample values', () => {
    const wav = encodeWav(Int16Array.from([0, 1, -1, 32767, -32768]), 8000);
    expect(
      [0, 1, 2, 3, 4].map((index) => wav.readInt16LE(44 + index * 2)),
    ).toEqual([0, 1, -1, 32767, -32768]);
  });

  it('skips chunks it does not need, including odd-sized ones', () => {
    const wav = encodeWav(new Int16Array(8000), 16000);
    expect(
      readWavInfo(withExtraChunk(wav, 'LIST', Buffer.from('abc'))).durationMs,
    ).toBe(500);
  });

  it('measures what is present when the header declares more data', () => {
    const wav = encodeWav(new Int16Array(16000), 16000);
    wav.writeUInt32LE(0xffffffff, 40);
    expect(readWavInfo(wav)).toMatchObject({
      dataBytes: 32000,
      durationMs: 1000,
    });
  });

  it('reads stereo length from the frame size', () => {
    const wav = encodeWav(new Int16Array(32000), 16000);
    wav.writeUInt16LE(2, 22); // channels
    wav.writeUInt32LE(64000, 28); // bytes per second
    wav.writeUInt16LE(4, 32); // block align
    expect(readWavInfo(wav)).toMatchObject({ channels: 2, durationMs: 1000 });
  });
});

describe('readWavInfo rejects', () => {
  const wav = () => encodeWav(new Int16Array(1600), 16000);

  it.each([
    ['an empty buffer', Buffer.alloc(0)],
    ['text', Buffer.from('this is not audio at all')],
    [
      'an MP3 header',
      Buffer.from('ID3\u0003\u0000\u0000\u0000\u0000\u0000\u0000xx'),
    ],
  ])('%s', (_label, buffer) => {
    expect(() => readWavInfo(buffer)).toThrow(WavFormatError);
    expect(() => readWavInfo(buffer)).toThrow('not a WAV file');
  });

  it('a file cut off inside the header', () => {
    expect(() => readWavInfo(wav().subarray(0, 30))).toThrow(
      'format chunk is truncated',
    );
  });

  it('a file without sample data', () => {
    expect(() => readWavInfo(wav().subarray(0, 36))).toThrow(
      'data chunk is missing',
    );
  });

  it('compressed audio in a WAV container', () => {
    const buffer = wav();
    buffer.writeUInt16LE(85, 20); // MP3
    expect(() => readWavInfo(buffer)).toThrow('only PCM WAV is supported');
  });

  it('a header whose numbers do not agree', () => {
    const buffer = wav();
    buffer.writeUInt16LE(3, 32); // block align
    expect(() => readWavInfo(buffer)).toThrow('format chunk is inconsistent');
  });

  it('a zero sample rate', () => {
    const buffer = wav();
    buffer.writeUInt32LE(0, 24);
    expect(() => readWavInfo(buffer)).toThrow('format chunk is inconsistent');
  });
});

describe('toneWav', () => {
  it('makes a clip of the requested length', () => {
    expect(readWavInfo(toneWav(750, 220)).durationMs).toBe(750);
  });

  it('is not silent and does not clip', () => {
    const wav = toneWav(200, 220);
    let peak = 0;
    for (let offset = 44; offset < wav.length; offset += 2) {
      peak = Math.max(peak, Math.abs(wav.readInt16LE(offset)));
    }
    expect(peak).toBeGreaterThan(1000);
    expect(peak).toBeLessThanOrEqual(6000);
  });

  it('starts and ends at silence', () => {
    const wav = toneWav(200, 220);
    expect(wav.readInt16LE(44)).toBe(0);
    expect(wav.readInt16LE(wav.length - 2)).toBe(0);
  });

  it('differs by pitch and repeats for the same input', () => {
    expect(toneWav(200, 220).equals(toneWav(200, 220))).toBe(true);
    expect(toneWav(200, 220).equals(toneWav(200, 330))).toBe(false);
  });

  it('never returns an empty clip', () => {
    expect(readWavInfo(toneWav(0, 220)).dataBytes).toBe(2);
  });
});

describe('pcmToWav', () => {
  it('puts a header in front of raw samples without changing them', () => {
    const pcm = Buffer.alloc(48000);
    for (let index = 0; index < pcm.length; index += 2) {
      pcm.writeInt16LE((index * 13) % 30000, index);
    }
    const wav = pcmToWav(pcm, 24000);
    expect(readWavInfo(wav)).toEqual({
      sampleRate: 24000,
      channels: 1,
      bitsPerSample: 16,
      dataBytes: 48000,
      durationMs: 1000,
    });
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  it('gives the same file as encodeWav', () => {
    const samples = Int16Array.from([0, 1, -1, 32767, -32768]);
    const pcm = Buffer.alloc(10);
    samples.forEach((value, index) => pcm.writeInt16LE(value, index * 2));
    expect(pcmToWav(pcm, 8000).equals(encodeWav(samples, 8000))).toBe(true);
  });

  it('drops half a sample at the end', () => {
    const wav = pcmToWav(Buffer.alloc(101), 16000);
    expect(wav.length).toBe(44 + 100);
    expect(readWavInfo(wav).dataBytes).toBe(100);
  });
});
