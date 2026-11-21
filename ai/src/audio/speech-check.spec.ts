import {
  measureSpeech,
  SILENT_BELOW_DBFS,
  speechProblem,
  STEADY_BELOW_DB,
} from './speech-check.js';
import { burstWav, encodeWav, toneWav } from './wav.js';

const RATE = 16000;

function wavOf(seconds: number, fill: (index: number) => number): Buffer {
  const samples = new Int16Array(RATE * seconds);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.round(fill(index));
  }
  return encodeWav(samples, RATE);
}

/** The same numbers on every run, so the noise is the same noise. */
function noise(amplitude: number) {
  let state = 12345;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return (state / 2147483648 - 0.5) * amplitude;
  };
}

describe('speechProblem', () => {
  it('lets a sound that comes and goes like syllables through', () => {
    const wav = burstWav(5000, 200);
    expect(speechProblem(wav)).toBeNull();
    expect(measureSpeech(wav)?.dynamicsDb).toBeGreaterThan(20);
  });

  it('refuses a recording with nothing in it', () => {
    expect(speechProblem(wavOf(5, () => 0))).toBe('SILENT');
  });

  it('refuses a recording of the room alone', () => {
    const hiss = noise(60);
    const wav = wavOf(5, hiss);
    expect(measureSpeech(wav)?.loudDbfs).toBeLessThan(SILENT_BELOW_DBFS);
    expect(speechProblem(wav)).toBe('SILENT');
  });

  it('refuses a test tone, which used to become a ready voice', () => {
    const wav = toneWav(5000, 220);
    expect(measureSpeech(wav)?.dynamicsDb).toBeLessThan(1);
    expect(speechProblem(wav)).toBe('STEADY');
  });

  it('refuses steady noise however loud it is', () => {
    expect(speechProblem(wavOf(5, noise(6500)))).toBe('STEADY');
    expect(speechProblem(wavOf(5, noise(30000)))).toBe('STEADY');
  });

  it('refuses noise that only drifts in level', () => {
    const hum = noise(6500);
    const wav = wavOf(20, (index) => {
      const gain =
        10 ** ((2 * Math.sin((2 * Math.PI * index) / (RATE * 10))) / 20);
      return hum() * gain;
    });
    expect(measureSpeech(wav)?.dynamicsDb).toBeLessThan(STEADY_BELOW_DB);
    expect(speechProblem(wav)).toBe('STEADY');
  });

  it('lets bursts over a noisy room through', () => {
    const room = noise(2000);
    const wav = wavOf(5, (index) => {
      const sounding = index % (RATE * 0.3) < RATE * 0.18;
      return (
        room() +
        (sounding ? Math.sin((2 * Math.PI * 200 * index) / RATE) * 8000 : 0)
      );
    });
    expect(speechProblem(wav)).toBeNull();
  });

  it('measures the first channel of a stereo recording', () => {
    const mono = burstWav(3000, 200);
    const frames = (mono.length - 44) / 2;
    const stereo = Buffer.alloc(44 + frames * 4);
    mono.copy(stereo, 0, 0, 44);
    stereo.writeUInt32LE(36 + frames * 4, 4);
    stereo.writeUInt16LE(2, 22); // channels
    stereo.writeUInt32LE(RATE * 4, 28); // bytes per second
    stereo.writeUInt16LE(4, 32); // block align
    stereo.writeUInt32LE(frames * 4, 40);
    for (let frame = 0; frame < frames; frame += 1) {
      stereo.writeInt16LE(mono.readInt16LE(44 + frame * 2), 44 + frame * 4);
      // The second channel is silent and must not halve the measure.
    }
    expect(measureSpeech(stereo)).toEqual(measureSpeech(mono));
  });

  it('does not judge what it cannot measure', () => {
    // Under a second: too few pieces to tell loud from quiet.
    expect(measureSpeech(toneWav(500, 220))).toBeNull();
    expect(speechProblem(toneWav(500, 220))).toBeNull();
    // 8-bit samples are read differently; nothing here claims to.
    const eightBit = Buffer.from(toneWav(3000, 220));
    eightBit.writeUInt16LE(8, 34);
    eightBit.writeUInt16LE(1, 32);
    eightBit.writeUInt32LE(RATE, 28);
    expect(speechProblem(eightBit)).toBeNull();
  });
});
