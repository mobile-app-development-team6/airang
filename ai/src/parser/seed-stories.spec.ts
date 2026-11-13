import { compareWithAnswer, validateAnswer } from './answer.js';
import { parseStory } from './parser.js';
import { listStoryIds, loadAnswer, loadMeta, loadText } from './seed.js';

const storyIds = listStoryIds();

describe('seed stories', () => {
  it('has the stories reviewed so far', () => {
    expect(storyIds).toEqual(['goldaxe', 'haedal', 'tortoise']);
  });

  describe.each(storyIds)('%s', (storyId) => {
    const meta = loadMeta(storyId);
    const answer = loadAnswer(storyId);
    const parsed = parseStory(loadText(storyId), meta.roles);

    it('has an answer the backend contract accepts', () => {
      expect(validateAnswer(answer)).toEqual([]);
    });

    it('is reproduced by the parser sentence for sentence', () => {
      const result = compareWithAnswer(parsed.sentences, answer.sentences);
      expect(result.mismatches).toEqual([]);
      expect(result.rate).toBe(1);
    });

    it('leaves no speaker undecided', () => {
      expect(parsed.unresolved).toEqual([]);
    });

    it('keeps the answer in step with the meta file', () => {
      expect(answer.storyId).toBe(storyId);
      expect(meta.storyId).toBe(storyId);
      expect(answer.title).toBe(meta.title);
      expect(answer.roles).toEqual(
        meta.roles.map((role) => ({ roleId: role.id, name: role.name })),
      );
    });
  });
});
