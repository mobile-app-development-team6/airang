import type { Database } from '../database/database.js';

export type StorySource = 'llm' | 'template';

export interface ShortStoryRecord {
  familyId: string;
  requestKey: string;
  fingerprint: string;
  /** With the child's name replaced by NAME_SLOT. */
  sentences: string[];
  source: StorySource;
  model: string | null;
  templateId: string | null;
  reason: string | null;
}

interface Row {
  family_id: string;
  request_key: string;
  fingerprint: string;
  sentences: string;
  source: StorySource;
  model: string | null;
  template_id: string | null;
  reason: string | null;
}

/**
 * One story per play record, kept so that it is written once and reads the
 * same every time. The child's name is not stored: see NAME_SLOT in the service.
 */
export class ShortStoryRepository {
  constructor(private readonly db: Database) {}

  find(familyId: string, requestKey: string): ShortStoryRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM short_stories WHERE family_id = ? AND request_key = ?',
      )
      .get(familyId, requestKey) as Row | undefined;
    if (!row) return null;
    return {
      familyId: row.family_id,
      requestKey: row.request_key,
      fingerprint: row.fingerprint,
      sentences: JSON.parse(row.sentences) as string[],
      source: row.source,
      model: row.model,
      templateId: row.template_id,
      reason: row.reason,
    };
  }

  save(story: ShortStoryRecord): void {
    this.db
      .prepare(
        `INSERT INTO short_stories
           (family_id, request_key, fingerprint, sentences, source, model, template_id, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        story.familyId,
        story.requestKey,
        story.fingerprint,
        JSON.stringify(story.sentences),
        story.source,
        story.model,
        story.templateId,
        story.reason,
        new Date().toISOString(),
      );
  }

  /** Returns whether there was a story to delete. */
  delete(familyId: string, requestKey: string): boolean {
    const result = this.db
      .prepare(
        'DELETE FROM short_stories WHERE family_id = ? AND request_key = ?',
      )
      .run(familyId, requestKey);
    return Number(result.changes) > 0;
  }
}
