/**
 * Turns an adapted story text into ordered sentences with a page and a speaker.
 * Rules only: no external calls, and the same input always gives the same output.
 * The authoring rules for the source text are in docs/story-parser.md.
 */

export const NARRATOR_ROLE = 'narrator';
export const UNKNOWN_ROLE = 'unknown';

export interface RoleEntry {
  id: string;
  name: string;
  /** Other names the text uses for this role, e.g. "아기 토끼" for the rabbit. */
  aliases?: string[];
}

export interface StorySentence {
  sentenceId: string;
  /** 0-based, like the Android StorySentence. */
  page: number;
  roleId: string;
  text: string;
}

export interface ParseResult {
  sentences: StorySentence[];
  /** sentenceIds of dialogue whose speaker the rules could not decide. */
  unresolved: string[];
}

export class StoryParseError extends Error {
  constructor(
    message: string,
    public readonly page: number,
  ) {
    super(`page ${page}: ${message}`);
    this.name = 'StoryParseError';
  }
}

/** A narration sentence names a speaker only when it contains one of these. */
export const SPEECH_VERB_STEMS = [
  '말했',
  '말하',
  '말씀하',
  '물었',
  '대답했',
  '답했',
  '외쳤',
  '소리쳤',
  '속삭였',
  '중얼거렸',
  '투덜거렸',
  '빌었',
  '부탁했',
  '노래했',
  '웃었',
  '울었',
];

// The speaker is the subject, so "곰에게" or "곰이랑" must not count.
const SUBJECT_PARTICLE = /^(?:께서|이|가|은|는|도)(?=[\s,]|$)/;
// A narration that opens with one of these belongs to the quote right before it.
const QUOTATIVE = /^(?:이라고|라고|이라며|라며|하고|하며)(?=\s|$)/;
const WORD_CHAR = /[\p{L}\p{N}]/u;

interface Item {
  kind: 'narration' | 'dialogue';
  page: number;
  text: string;
}

interface Alias {
  text: string;
  roleId: string;
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

function splitPages(raw: string): string[] {
  const text = raw
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[“”„‟]/g, '"');
  const pages = text.split(/^[ \t]*---[ \t]*$/m).map((page) => page.trim());
  // A separator after the last page is harmless; an empty page in between is a mistake.
  if (pages.length > 1 && pages[pages.length - 1] === '') pages.pop();
  pages.forEach((page, index) => {
    if (!page) throw new StoryParseError('page is empty', index);
  });
  return pages;
}

function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  const push = (part: string) => {
    const sentence = collapse(part);
    if (WORD_CHAR.test(sentence)) sentences.push(sentence);
  };
  for (const line of text.split('\n')) {
    let start = 0;
    for (const match of line.matchAll(/[.?!]+/g)) {
      const run = match[0];
      const end = match.index + run.length;
      if (/^\.{2,}$/.test(run)) continue; // "..." is a pause, not an ending
      const before = line[match.index - 1] ?? '';
      const after = line[end] ?? '';
      if (run === '.' && /\d/.test(before) && /\d/.test(after)) continue; // 3.5
      if (after && !/\s/.test(after)) continue;
      push(line.slice(start, end));
      start = end;
    }
    push(line.slice(start));
  }
  return sentences;
}

function toItems(pages: string[]): Item[] {
  const items: Item[] = [];
  pages.forEach((pageText, page) => {
    const parts = pageText.split('"');
    if (parts.length % 2 === 0) {
      throw new StoryParseError('quotation mark is not closed', page);
    }
    parts.forEach((part, index) => {
      if (index % 2 === 1) {
        // One quote is one utterance, even when it holds several sentences.
        const text = collapse(part);
        if (!text) throw new StoryParseError('quotation is empty', page);
        items.push({ kind: 'dialogue', page, text });
      } else {
        for (const text of splitSentences(part)) {
          items.push({ kind: 'narration', page, text });
        }
      }
    });
  });
  return items;
}

function toAliases(roles: RoleEntry[]): Alias[] {
  const aliases: Alias[] = [];
  for (const role of roles) {
    if (role.id === NARRATOR_ROLE) continue;
    for (const text of new Set([role.name, ...(role.aliases ?? [])])) {
      if (text.trim()) aliases.push({ text: text.trim(), roleId: role.id });
    }
  }
  // Longest first, so "아기 토끼" wins over "토끼" at the same place.
  return aliases.sort((a, b) => b.text.length - a.text.length);
}

/** The subject closest before the last speech verb, or null. */
export function findSpeaker(
  sentence: string,
  roles: RoleEntry[],
): string | null {
  return speakerOf(sentence, toAliases(roles));
}

function speakerOf(sentence: string, aliases: Alias[]): string | null {
  let verbAt = -1;
  for (const stem of SPEECH_VERB_STEMS) {
    verbAt = Math.max(verbAt, sentence.lastIndexOf(stem));
  }
  if (verbAt < 0) return null;

  let best: { at: number; roleId: string } | null = null;
  const taken: Array<[number, number]> = [];
  for (const alias of aliases) {
    let from = 0;
    for (;;) {
      const at = sentence.indexOf(alias.text, from);
      if (at < 0 || at >= verbAt) break;
      from = at + 1;
      const end = at + alias.text.length;
      if (taken.some(([start, stop]) => at < stop && end > start)) continue;
      // "누이" inside "오누이" is a different word.
      if (at > 0 && WORD_CHAR.test(sentence[at - 1])) continue;
      if (!SUBJECT_PARTICLE.test(sentence.slice(end))) continue;
      taken.push([at, end]);
      if (!best || at > best.at) best = { at, roleId: alias.roleId };
    }
  }
  return best?.roleId ?? null;
}

export function parseStory(raw: string, roles: RoleEntry[]): ParseResult {
  if (!roles.some((role) => role.id === NARRATOR_ROLE)) {
    throw new Error(`roles must include "${NARRATOR_ROLE}"`);
  }
  const aliases = toAliases(roles);
  const items = toItems(splitPages(raw));

  const claimed = new Set<number>(); // narration already used as a trailing "…가 말했어요"
  const history: string[] = []; // speakers of the dialogue so far
  let narrationSinceDialogue = Number.POSITIVE_INFINITY;

  const roleIds = items.map((item, index) => {
    if (item.kind === 'narration') {
      narrationSinceDialogue += 1;
      return NARRATOR_ROLE;
    }
    const narrationAt = (at: number) =>
      items[at]?.kind === 'narration' ? at : -1;
    const prev = narrationAt(index - 1);
    // The next page is a new scene, so its first sentence cannot name this speaker.
    const next =
      items[index + 1]?.page === item.page ? narrationAt(index + 1) : -1;
    let trailing = false;
    const claim = (at: number, text = items[at].text) => {
      const speaker = speakerOf(text, aliases);
      if (speaker) {
        claimed.add(at);
        trailing = true;
      }
      return speaker;
    };

    let speaker: string | null = null;
    // 1. "…"라고 토끼가 말했어요.
    if (next >= 0 && QUOTATIVE.test(items[next].text)) speaker = claim(next);
    // 2. 토끼가 "…" 하고 말했어요. The quote sits inside one sentence, so read both halves together.
    if (
      !speaker &&
      prev >= 0 &&
      next >= 0 &&
      !claimed.has(prev) &&
      !/[.?!…]$/.test(items[prev].text)
    ) {
      speaker = claim(next, `${items[prev].text} ${items[next].text}`);
    }
    // 3. 토끼가 말했어요. "…"
    if (!speaker && prev >= 0 && !claimed.has(prev)) {
      speaker = speakerOf(items[prev].text, aliases);
    }
    // 4. "…" 토끼가 말했어요.
    if (!speaker && next >= 0) speaker = claim(next);
    // 5. Two people taking turns, as long as the conversation was not interrupted.
    if (
      !speaker &&
      narrationSinceDialogue <= 1 &&
      history.length >= 2 &&
      history[history.length - 1] !== history[history.length - 2]
    ) {
      speaker = history[history.length - 2];
    }

    // A trailing "…가 말했어요" is part of this quote, not a break in the conversation.
    narrationSinceDialogue = trailing ? -1 : 0;
    if (speaker) {
      history.push(speaker);
      return speaker;
    }
    history.length = 0;
    return UNKNOWN_ROLE;
  });

  const sentences = items.map((item, index) => ({
    sentenceId: `s${index + 1}`,
    page: item.page,
    roleId: roleIds[index],
    text: item.text,
  }));
  return {
    sentences,
    unresolved: sentences
      .filter((sentence) => sentence.roleId === UNKNOWN_ROLE)
      .map((sentence) => sentence.sentenceId),
  };
}
