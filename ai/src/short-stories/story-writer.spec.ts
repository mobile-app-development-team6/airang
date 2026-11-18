import { DisabledStoryWriter } from './disabled-story-writer.js';
import { MockStoryWriter } from './mock-story-writer.js';
import { buildPrompt } from './prompt.js';
import { readStory } from './story-output.js';
import { createStoryWriter } from './story-writer.module.js';
import { StoryWriterError } from './story-writer.js';
import type { StoryWriterErrorCode } from './story-writer.js';

const promptFor = (childName: string) =>
  buildPrompt({
    childName,
    ageMonths: 42,
    playTitle: '종이컵 탑 쌓기',
    category: '마음',
    reaction: '즐거워요',
    memo: null,
  });
const never = () => new AbortController().signal;

async function codeOf(
  run: () => Promise<unknown>,
): Promise<StoryWriterErrorCode> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(StoryWriterError);
    return (error as StoryWriterError).code;
  }
  throw new Error('expected the writer to reject');
}

describe('StoryWriterError', () => {
  it('carries the code as its only message', () => {
    const error = new StoryWriterError('RATE_LIMITED');
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.message).toBe('RATE_LIMITED');
  });
});

describe('createStoryWriter', () => {
  it('builds the writer named in the configuration', () => {
    expect(createStoryWriter('mock')).toBeInstanceOf(MockStoryWriter);
    expect(createStoryWriter('disabled')).toBeInstanceOf(DisabledStoryWriter);
  });
});

describe('DisabledStoryWriter', () => {
  it('says it is not simulated and refuses to write', async () => {
    const writer = new DisabledStoryWriter();
    expect(writer.name).toBe('disabled');
    expect(writer.simulated).toBe(false);
    expect(await codeOf(() => writer.write())).toBe('UNAVAILABLE');
  });
});

describe('MockStoryWriter', () => {
  it('says that it is simulated', () => {
    const writer = new MockStoryWriter();
    expect(writer.name).toBe('mock');
    expect(writer.simulated).toBe(true);
    expect(writer.model).toBe('mock-story-v1');
  });

  it.each(['지우', '지훈', '우리 아이'])(
    'answers with a story that passes the check for %s',
    async (name) => {
      const writer = new MockStoryWriter();
      const raw = await writer.write(promptFor(name), never());
      const reading = readStory(raw, { name, title: null });
      expect(reading.ok).toBe(true);
      expect(raw.startsWith(name)).toBe(true);
    },
  );

  it('records every prompt it was given', async () => {
    const writer = new MockStoryWriter();
    await writer.write(promptFor('지우'), never());
    writer.failNext('UNAVAILABLE');
    await codeOf(() => writer.write(promptFor('서연'), never()));
    expect(writer.callCount()).toBe(2);
    expect(writer.prompts[1].user).toContain('아이 이름: 서연');
  });

  it('answers with the planned text once, then as usual', async () => {
    const writer = new MockStoryWriter();
    writer.replyNext('Hello!');
    expect(await writer.write(promptFor('지우'), never())).toBe('Hello!');
    expect(await writer.write(promptFor('지우'), never())).toContain('지우는');
  });

  it.each<StoryWriterErrorCode>([
    'UNAVAILABLE',
    'RATE_LIMITED',
    'QUOTA_EXCEEDED',
    'AUTH_FAILED',
    'REFUSED',
  ])('fails once with %s when told to', async (code) => {
    const writer = new MockStoryWriter();
    writer.failNext(code);
    expect(await codeOf(() => writer.write(promptFor('지우'), never()))).toBe(
      code,
    );
    await expect(writer.write(promptFor('지우'), never())).resolves.toContain(
      '지우',
    );
  });

  it('waits before answering when told to', async () => {
    const writer = new MockStoryWriter();
    writer.delayNext(40);
    const startedAt = Date.now();
    await writer.write(promptFor('지우'), never());
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(35);
  });

  it('stops waiting as soon as the caller gives up', async () => {
    const writer = new MockStoryWriter();
    writer.delayNext(10_000);
    const controller = new AbortController();
    const startedAt = Date.now();
    const pending = codeOf(() =>
      writer.write(promptFor('지우'), controller.signal),
    );
    controller.abort();
    expect(await pending).toBe('TIMEOUT');
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it('does not start waiting for a caller that has already given up', async () => {
    const writer = new MockStoryWriter();
    writer.delayNext(10_000);
    expect(
      await codeOf(() => writer.write(promptFor('지우'), AbortSignal.abort())),
    ).toBe('TIMEOUT');
  });
});
