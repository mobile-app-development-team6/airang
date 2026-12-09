import { asTopic } from './korean.js';
import { StoryWriterError } from './story-writer.js';
import type {
  StoryPrompt,
  StoryWriter,
  StoryWriterErrorCode,
} from './story-writer.js';

interface Planned {
  reply?: string;
  error?: StoryWriterErrorCode;
  delayMs?: number;
}

/** Resolves after the delay, or fails at once when the caller gives up. */
function wait(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new StoryWriterError('TIMEOUT'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, delayMs);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Development and test stand-in for a language model. It does not write: it
 * returns the same three sentences with the child's name in them, whatever
 * the play was. For a demo without a key, the templates (STORY_WRITER=disabled)
 * are the better choice; this exists to exercise the path around a real model.
 */
export class MockStoryWriter implements StoryWriter {
  readonly name = 'mock';
  readonly simulated = true;
  readonly model = 'mock-story-v1';

  /** Every prompt that reached the writer, including the ones that failed. */
  readonly prompts: StoryPrompt[] = [];

  private readonly planned: Planned[] = [];

  callCount(): number {
    return this.prompts.length;
  }

  /** The next call answers with this text instead of the usual story. */
  replyNext(reply: string, delayMs = 0): void {
    this.planned.push({ reply, delayMs });
  }

  /** The next call fails with this code. */
  failNext(error: StoryWriterErrorCode): void {
    this.planned.push({ error });
  }

  /** The next call takes this long before answering as usual. */
  delayNext(delayMs: number): void {
    this.planned.push({ delayMs });
  }

  async write(prompt: StoryPrompt, signal: AbortSignal): Promise<string> {
    this.prompts.push(prompt);
    const plan = this.planned.shift() ?? {};
    if (plan.delayMs) await wait(plan.delayMs, signal);
    if (plan.error) throw new StoryWriterError(plan.error);
    if (plan.reply !== undefined) return plan.reply;

    const name = /^아이 이름: (.+)$/m.exec(prompt.user)?.[1] ?? '아이';
    return [
      `${asTopic(name)} 오늘 신나는 놀이 시간을 보냈어요.`,
      '웃음소리가 방 안에 가득했어요.',
      '내일 또 같이 놀아요.',
    ].join('\n');
  }
}
