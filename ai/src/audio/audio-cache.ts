import type { Database } from '../database/database.js';
import type { LocalAudioStorage } from './audio-storage.js';

export interface CachedAudio {
  cacheKey: string;
  voiceId: string;
  fileName: string;
  contentType: string;
  durationMs: number;
  bytes: number;
}

interface Row {
  cache_key: string;
  voice_id: string;
  file_name: string;
  content_type: string;
  duration_ms: number;
  bytes: number;
}

const toCached = (row: Row): CachedAudio => ({
  cacheKey: row.cache_key,
  voiceId: row.voice_id,
  fileName: row.file_name,
  contentType: row.content_type,
  durationMs: row.duration_ms,
  bytes: row.bytes,
});

/** Generated sentence audio: a row per clip, and the clip itself in storage. */
export class AudioCache {
  constructor(
    private readonly db: Database,
    private readonly storage: LocalAudioStorage,
  ) {}

  /** A hit needs both the row and the file. A row without its file is dropped. */
  get(cacheKey: string): CachedAudio | null {
    const row = this.db
      .prepare('SELECT * FROM audio_cache WHERE cache_key = ?')
      .get(cacheKey) as Row | undefined;
    if (!row) return null;
    if (!this.storage.exists(row.file_name)) {
      this.db
        .prepare('DELETE FROM audio_cache WHERE cache_key = ?')
        .run(cacheKey);
      return null;
    }
    return toCached(row);
  }

  put(entry: Omit<CachedAudio, 'bytes'>, audio: Buffer): CachedAudio {
    this.storage.save(entry.fileName, audio);
    this.db
      .prepare(
        `INSERT INTO audio_cache (cache_key, voice_id, file_name, content_type, duration_ms, bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (cache_key) DO UPDATE SET
           voice_id = excluded.voice_id, file_name = excluded.file_name,
           content_type = excluded.content_type, duration_ms = excluded.duration_ms,
           bytes = excluded.bytes, created_at = excluded.created_at`,
      )
      .run(
        entry.cacheKey,
        entry.voiceId,
        entry.fileName,
        entry.contentType,
        entry.durationMs,
        audio.length,
        new Date().toISOString(),
      );
    return { ...entry, bytes: audio.length };
  }

  /** Removes every clip made with a voice. Returns how many were removed. */
  purgeVoice(voiceId: string): number {
    const rows = this.db
      .prepare('SELECT file_name FROM audio_cache WHERE voice_id = ?')
      .all(voiceId) as Array<{ file_name: string }>;
    for (const row of rows) this.storage.delete(row.file_name);
    this.db.prepare('DELETE FROM audio_cache WHERE voice_id = ?').run(voiceId);
    return rows.length;
  }
}
