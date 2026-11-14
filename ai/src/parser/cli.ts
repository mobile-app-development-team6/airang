import { compareWithAnswer, toAnswer, validateAnswer } from './answer.js';
import { parseStory } from './parser.js';
import { readingProblems, shelfProblems } from './reading-rules.js';
import { listStoryIds, loadAnswer, loadMeta, loadText } from './seed.js';

/** Prints a first version of `<storyId>.json` for a person to review and fix. */
function draft(storyId: string): number {
  const meta = loadMeta(storyId);
  const { sentences, unresolved } = parseStory(loadText(storyId), meta.roles);
  console.log(JSON.stringify(toAnswer(meta, sentences), null, 2));
  if (unresolved.length) {
    console.error(`unknown speaker: ${unresolved.join(', ')}`);
  }
  return 0;
}

/** Shows how closely the parser reproduces each reviewed answer. */
function report(): number {
  let failed = false;
  const answers = [];
  for (const storyId of listStoryIds()) {
    const meta = loadMeta(storyId);
    const answer = loadAnswer(storyId);
    answers.push(answer);
    const parsed = parseStory(loadText(storyId), meta.roles);
    const result = compareWithAnswer(parsed.sentences, answer.sentences);
    const problems = [...validateAnswer(answer), ...readingProblems(answer)];
    const percent = (result.rate * 100).toFixed(1);
    console.log(
      `${storyId.padEnd(12)} ${result.matched}/${result.total} (${percent}%)` +
        `  unknown ${parsed.unresolved.length}  answer problems ${problems.length}`,
    );
    for (const mismatch of result.mismatches) {
      console.log(
        `  #${mismatch.index} ${mismatch.field}: expected ${JSON.stringify(mismatch.expected)}, got ${JSON.stringify(mismatch.actual)}`,
      );
    }
    for (const problem of problems) console.log(`  ${problem}`);
    if (result.rate < 1 || problems.length) failed = true;
  }
  for (const problem of shelfProblems(answers)) {
    console.log(`shelf: ${problem}`);
    failed = true;
  }
  return failed ? 1 : 0;
}

const [command = 'report', storyId] = process.argv.slice(2);
if (command === 'draft' && storyId) {
  process.exitCode = draft(storyId);
} else if (command === 'report') {
  process.exitCode = report();
} else {
  console.error('usage: cli.js report | cli.js draft <storyId>');
  process.exitCode = 2;
}
