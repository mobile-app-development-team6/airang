import { compareWithAnswer, validateAnswer } from './answer.js';
import { parseStory } from './parser.js';
import { readingProblems, shelfProblems } from './reading-rules.js';
import { listStoryIds, loadAnswer, loadMeta, loadText } from './seed.js';

const storyIds = listStoryIds();

describe('seed stories', () => {
  it('has the stories reviewed so far', () => {
    expect(storyIds).toEqual([
      'antgrass',
      'brothers',
      'citymouse',
      'duckling',
      'foxcrane',
      'foxcrow',
      'goldaxe',
      'gotgam',
      'haedal',
      'heungbu',
      'hokburi',
      'jara',
      'lionmouse',
      'patjuk',
      'sunwind',
      'threebears',
      'tigertrial',
      'tortoise',
      'turnip',
      'wolfboy',
    ]);
  });

  it('has no two books a reader could not tell apart', () => {
    expect(shelfProblems(storyIds.map(loadAnswer))).toEqual([]);
  });

  describe.each(storyIds)('%s', (storyId) => {
    const meta = loadMeta(storyId);
    const answer = loadAnswer(storyId);
    const parsed = parseStory(loadText(storyId), meta.roles);

    it('has an answer the backend contract accepts', () => {
      expect(validateAnswer(answer)).toEqual([]);
    });

    it('is ready to be read aloud to a child', () => {
      expect(readingProblems(answer)).toEqual([]);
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
      const { roles, ...fields } = meta;
      expect(answer).toMatchObject(fields);
      expect(answer.roles).toEqual(
        roles.map((role) => ({ roleId: role.id, name: role.name })),
      );
    });
  });
});
