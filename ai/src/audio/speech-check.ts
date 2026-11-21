import { locateWavData } from './wav.js';

/**
 * A light look at a voice sample before it is sent to be cloned. It does not
 * recognise a human voice. It catches the two recordings that can never make
 * one: nothing audible, and a sound that never changes, such as a test tone or
 * a hum. Both used to come back as a "ready" voice, and the family only found
 * out after a story had been made and paid for.
 */

/** Loudness is measured over pieces of this length. */
const FRAME_MS = 20;
/** The loudest frames of a recording stay under this when nobody spoke. */
export const SILENT_BELOW_DBFS = -50;
/**
 * Speech has syllables and pauses: its quiet frames lie far below its loud
 * ones. Five recordings of people reading, of 5 to 123 seconds, measured 28 to
 * 37 dB here. A tone and steady noise measured under 1, and noise that drifts
 * 3 dB up and down measured 5.8.
 */
export const STEADY_BELOW_DB = 6;

export type SpeechProblem = 'SILENT' | 'STEADY';

export interface SpeechMeasure {
  /** Level of the loud frames (95th percentile), in dB below full scale. */
  loudDbfs: number;
  /** How far the quiet frames (10th percentile) lie below the loud ones. */
  dynamicsDb: number;
}

const PCM = 1;

/**
 * Measures a 16-bit PCM WAV. Null for any other encoding, and for a clip too
 * short to measure: the caller then has nothing to go by and lets it pass.
 */
export function measureSpeech(sample: Buffer): SpeechMeasure | null {
  const wav = locateWavData(sample);
  if (wav.encoding !== PCM || wav.bitsPerSample !== 16) return null;
  const frameSamples = Math.round((wav.sampleRate * FRAME_MS) / 1000);
  const totalSamples = Math.floor(wav.dataBytes / (2 * wav.channels));
  const frames = Math.floor(totalSamples / frameSamples);
  if (frameSamples < 1 || frames < 50) return null;

  const levels = new Float64Array(frames);
  const stride = 2 * wav.channels;
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    // The first channel is enough to tell speech from none.
    let at = wav.dataOffset + frame * frameSamples * stride;
    for (let index = 0; index < frameSamples; index += 1, at += stride) {
      const value = sample.readInt16LE(at) / 32768;
      sum += value * value;
    }
    // -120 stands for digital silence, where the logarithm has no value.
    levels[frame] = Math.max(-120, 10 * Math.log10(sum / frameSamples));
  }
  levels.sort();
  const at = (share: number) =>
    levels[Math.min(frames - 1, Math.floor(share * frames))];
  const loudDbfs = at(0.95);
  return { loudDbfs, dynamicsDb: loudDbfs - at(0.1) };
}

/** Why a sample cannot be a voice, or null when nothing speaks against it. */
export function speechProblem(sample: Buffer): SpeechProblem | null {
  const measure = measureSpeech(sample);
  if (!measure) return null;
  if (measure.loudDbfs < SILENT_BELOW_DBFS) return 'SILENT';
  if (measure.dynamicsDb < STEADY_BELOW_DB) return 'STEADY';
  return null;
}
