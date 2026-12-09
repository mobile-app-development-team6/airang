import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

export const AUDIO_STORAGE = Symbol('AUDIO_STORAGE');

/** `<sha256>.wav` or `<sha256>.mp3`. Nothing else can be read or written. */
export const AUDIO_FILE_NAME = /^[0-9a-f]{64}\.(?:wav|mp3)$/;

/**
 * Keeps generated audio as files in one folder.
 * Calls are synchronous on purpose: a clip is small, and it lets callers check
 * a voice and store its audio without anything else running in between.
 */
export class LocalAudioStorage {
  readonly directory: string;

  constructor(directory: string) {
    this.directory = resolve(directory);
    mkdirSync(this.directory, { recursive: true });
  }

  private pathOf(fileName: string): string {
    if (!AUDIO_FILE_NAME.test(fileName)) {
      throw new Error('invalid audio file name');
    }
    return join(this.directory, fileName);
  }

  save(fileName: string, audio: Buffer): void {
    const target = this.pathOf(fileName);
    // Write beside the target and rename, so a reader never sees half a file.
    const temporary = join(this.directory, `.${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, audio);
      renameSync(temporary, target);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }

  exists(fileName: string): boolean {
    return AUDIO_FILE_NAME.test(fileName) && existsSync(this.pathOf(fileName));
  }

  read(fileName: string): Buffer | null {
    return this.exists(fileName) ? readFileSync(this.pathOf(fileName)) : null;
  }

  /** Does nothing when the file is already gone. */
  delete(fileName: string): void {
    rmSync(this.pathOf(fileName), { force: true });
  }
}
