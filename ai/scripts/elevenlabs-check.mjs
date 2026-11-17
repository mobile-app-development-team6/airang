// Checks the ElevenLabs provider against the real service, with the key from
// ai/.env. See docs/elevenlabs.md for what each step proves.
//
//   node scripts/elevenlabs-check.mjs
//       Free. Reads the plan and looks at how the service answers a voice that
//       does not exist and, on a plan without voice cloning, a request to
//       clone. Spends no characters and makes no voice.
//   node scripts/elevenlabs-check.mjs --spend
//       Also clones a voice, reads a few Korean sentences in it, and deletes
//       it. Spends characters, and holds one voice slot until it is deleted.
//       On a plan without voice cloning a stock voice reads the sentences.
//   --sample <file.wav>    the recording to clone (5-60 seconds, PCM WAV).
//                          Without it, one of the account's stock voices reads
//                          a sample, which costs more characters.
//   --max-characters <n>   refuse to spend more than this (default 400)
//
// The key is never printed. Run `npm run build` first, or use
// `npm run integration:elevenlabs`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AI_DIR = fileURLToPath(new URL('..', import.meta.url));

// The sentences come from seed/stories: narration, a shout, and sound words.
const SENTENCES = [
  {
    name: 'narration',
    text: '넓은 들판에서 커다란 사자가 낮잠을 자고 있었어요.',
  },
  { name: 'shout', text: '어흥! 누가 나 좀 도와줘!' },
  { name: 'sound-words', text: '영차, 영차. 거의 다 됐어요.' },
  { name: 'slow', text: '그날부터 둘은 좋은 친구가 되었답니다.', speed: 0.8 },
];
// Read by a stock voice when no recording is given. About ten seconds.
const SAMPLE_TEXT =
  '안녕하세요. 오늘은 아이와 함께 읽을 동화를 준비했어요. 옛날 옛날 깊은 산골에 사이좋은 오누이가 살았어요. 천천히, 또박또박 읽어 볼게요.';
/** Well formed, and not anyone's voice. */
const NO_SUCH_VOICE = 'AAAAAAAAAAAAAAAAAAAA';
// Asked of a voice just deleted, to see whether it still reads.
const AFTER_DELETE_TEXT = '안녕';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const spend = args.includes('--spend');
const samplePath = option('--sample');
const maxCharacters = Number(option('--max-characters') ?? 400);

const results = [];
/** Clips the service made in this run. Each one is charged. */
let clipsMade = 0;
function report(ok, name, detail = '') {
  results.push({ ok, name });
  console.log(
    `${ok ? '  ok  ' : '  FAIL'} ${name}${detail ? ` — ${detail}` : ''}`,
  );
}
const note = (text) => console.log(`  note ${text}`);

/** KEY=value lines of ai/.env. The process environment wins. */
function readSettings() {
  const fromFile = {};
  const path = join(AI_DIR, '.env');
  if (existsSync(path)) {
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match) fromFile[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  const read = (name) => process.env[name] ?? fromFile[name];
  return {
    apiKey: read('ELEVENLABS_API_KEY'),
    modelId: read('ELEVENLABS_MODEL') || 'eleven_multilingual_v2',
    baseUrl: (
      read('ELEVENLABS_BASE_URL') || 'https://api.elevenlabs.io'
    ).replace(/\/+$/, ''),
  };
}

const settings = readSettings();
if (!settings.apiKey) {
  console.error(
    'ELEVENLABS_API_KEY is not set. Put it in ai/.env (never commit that file) and run again.',
  );
  process.exit(2);
}
if (!Number.isInteger(maxCharacters) || maxCharacters < 1) {
  console.error('--max-characters must be a positive whole number');
  process.exit(2);
}
if (!existsSync(join(AI_DIR, 'dist', 'provider'))) {
  console.error('dist/ is missing. Run `npm run build` first.');
  process.exit(2);
}

const load = (path) => import(pathToFileURL(join(AI_DIR, 'dist', path)).href);
const { ElevenLabsVoiceProvider } = await load(
  'provider/elevenlabs-voice-provider.js',
);
const { ProviderError } = await load('provider/voice-provider.js');
const { pcmToWav, readWavInfo } = await load('audio/wav.js');

const providerLog = [];
const provider = new ElevenLabsVoiceProvider({
  ...settings,
  timeoutMs: 60000,
  log: (message) => providerLog.push(message),
});

/** A direct request, to see the raw status and vendor code behind our mapping. */
async function raw(method, path, body) {
  const response = await fetch(`${settings.baseUrl}${path}`, {
    method,
    headers: {
      'xi-api-key': settings.apiKey,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // not JSON
  }
  const id = (value) =>
    typeof value === 'string' && /^[a-z0-9_]{1,64}$/.test(value) ? value : '';
  const detail = json?.detail ?? {};
  return {
    status: response.status,
    json,
    // The exact case, then the wider code and the family it belongs to.
    vendorCode: id(detail.status) || id(detail.code),
    vendorFamily: [id(detail.code), id(detail.type)].filter(Boolean).join(', '),
  };
}
const shape = (answer) =>
  `http ${answer.status}${answer.vendorCode ? ` ${answer.vendorCode}` : ''}` +
  `${answer.vendorFamily ? ` (${answer.vendorFamily})` : ''}`;

/** A few seconds of a soft tone in a WAV file. Nobody's voice. */
function tone(seconds) {
  const rate = 16000;
  const pcm = Buffer.alloc(rate * seconds * 2);
  for (let index = 0; index < rate * seconds; index += 1) {
    const value = Math.sin((2 * Math.PI * 220 * index) / rate) * 6000;
    pcm.writeInt16LE(Math.round(value), index * 2);
  }
  return pcmToWav(pcm, rate);
}

async function outcome(task) {
  const startedAt = Date.now();
  try {
    return { value: await task(), ms: Date.now() - startedAt };
  } catch (error) {
    return {
      error:
        error instanceof ProviderError
          ? error.code
          : `unexpected ${error?.name}`,
      ms: Date.now() - startedAt,
    };
  }
}

async function subscription() {
  const answer = await raw('GET', '/v1/user/subscription');
  if (answer.status !== 200 || !answer.json) return { answer };
  const plan = answer.json;
  return {
    answer,
    plan: {
      tier: plan.tier,
      status: plan.status,
      used: plan.character_count,
      limit: plan.character_limit,
      left: plan.character_limit - plan.character_count,
      canClone: plan.can_use_instant_voice_cloning,
      voicesUsed: plan.voice_slots_used,
      voiceLimit: plan.voice_limit,
    },
  };
}

console.log(`== ElevenLabs at ${settings.baseUrl}, model ${settings.modelId}`);
console.log('\n== 1. account (free)');
const before = await subscription();
if (before.plan) {
  const plan = before.plan;
  report(true, 'the key is accepted', `plan ${plan.tier} (${plan.status})`);
  note(`characters: ${plan.used} used of ${plan.limit}, ${plan.left} left`);
  note(`voice slots: ${plan.voicesUsed} used of ${plan.voiceLimit}`);
  report(
    plan.canClone === true,
    'the plan can clone a voice',
    plan.canClone === true ? '' : 'can_use_instant_voice_cloning is not true',
  );
} else {
  report(
    false,
    'the plan can be read',
    `${shape(before.answer)}. A key limited to some features needs "User: read" for this step.`,
  );
}

console.log('\n== 2. a voice that does not exist (free)');
{
  const answer = await raw(
    'POST',
    `/v1/text-to-speech/${NO_SUCH_VOICE}?output_format=pcm_24000`,
    { text: '안녕', model_id: settings.modelId },
  );
  note(`text to speech answers ${shape(answer)}`);
  const mapped = await outcome(() =>
    provider.synthesize({ text: '안녕', providerVoiceId: NO_SUCH_VOICE }),
  );
  report(
    mapped.error === 'VOICE_NOT_FOUND',
    'the provider reports VOICE_NOT_FOUND',
    mapped.error ?? 'it returned audio',
  );

  const removal = await raw('DELETE', `/v1/voices/${NO_SUCH_VOICE}`);
  note(`delete answers ${shape(removal)}`);
  const removed = await outcome(() => provider.deleteVoice(NO_SUCH_VOICE));
  report(
    !removed.error,
    'deleting it counts as already deleted',
    removed.error ?? '',
  );

  note(
    'refused requests are not charged. The account count moves about a minute late, ' +
      'so the count at the top of the next run is what shows it.',
  );
}

// When the plan could not be read, cloning is tried and the answer tells.
const cloning = !before.plan || before.plan.canClone === true;
if (!cloning) {
  console.log('\n== 2b. cloning on a plan without it (free)');
  // The plan refuses before anything is made. The sample is a tone, not a person.
  const refused = await outcome(() =>
    provider.cloneVoice({
      label: `airang-check-${Date.now()}`,
      sample: tone(6),
      sampleContentType: 'audio/wav',
    }),
  );
  if (!refused.error) {
    await outcome(() => provider.deleteVoice(refused.value.providerVoiceId));
  }
  report(
    refused.error === 'QUOTA_EXCEEDED',
    'the provider reports QUOTA_EXCEEDED',
    refused.error ?? 'a voice was made after all, and deleted again',
  );
}

if (!spend) {
  console.log(
    '\n== 3. clone, read, delete: skipped. Add --spend to run it (it spends characters).',
  );
} else {
  console.log('\n== 3. clone, read, delete (spends characters)');
  const readingCost = SENTENCES.reduce(
    (sum, item) => sum + item.text.length,
    0,
  );
  const sampleCost = cloning && !samplePath ? SAMPLE_TEXT.length : 0;
  // Charged only when the deleted voice still reads.
  const afterDeleteCost = cloning ? AFTER_DELETE_TEXT.length : 0;
  const planned = readingCost + sampleCost + afterDeleteCost;
  note(
    `plan: ${planned} characters (${readingCost} for ${SENTENCES.length} sentences` +
      `${sampleCost ? `, ${sampleCost} for a sample read by a stock voice` : ''}` +
      `${afterDeleteCost ? `, up to ${afterDeleteCost} for a read after the deletion` : ''}), limit ${maxCharacters}`,
  );
  const left = before.plan?.left;
  if (planned > maxCharacters) {
    report(
      false,
      'the plan fits --max-characters',
      `${planned} > ${maxCharacters}`,
    );
  } else if (left !== undefined && planned > left) {
    report(false, 'the account has enough characters', `${left} left`);
  } else if (
    cloning &&
    before.plan &&
    before.plan.voicesUsed >= before.plan.voiceLimit
  ) {
    report(
      false,
      'a voice slot is free',
      'delete a voice in the ElevenLabs console first',
    );
  } else {
    const directory = join(
      AI_DIR,
      '.data',
      'elevenlabs-check',
      new Date().toISOString().replace(/[:.]/g, '-'),
    );
    mkdirSync(directory, { recursive: true });
    await spendRun(directory);
  }
}

async function spendRun(directory) {
  if (cloning) {
    await cloneRun(directory);
  } else {
    const stock = await stockVoice();
    if (stock) {
      note(
        `the plan cannot clone a voice, so stock voice "${stock.name}" reads the sentences. ` +
          'Whether a clone sounds like its speaker is not checked.',
      );
      await readSentences(directory, stock.voice_id);
    }
  }

  const after = await settledSubscription();
  if (before.plan && after.plan) {
    note(
      `characters the account counted for this run: ${after.plan.used - before.plan.used}, ${after.plan.left} left`,
    );
    report(
      after.plan.voicesUsed === before.plan.voicesUsed,
      'no voice slot is left in use',
      `${after.plan.voicesUsed} of ${after.plan.voiceLimit}`,
    );
  }
  console.log(`\n  Listen to the clips in ${directory}`);
}

/**
 * The account count moves about a minute after the requests, and in steps, so
 * reading it once says nothing was spent and reading it at the first step says
 * too little. Waits until it has moved and then held for half a minute.
 */
async function settledSubscription() {
  let last = await subscription();
  if (!before.plan || clipsMade === 0) return last;
  note('waiting for the account count to settle (up to 3 minutes)');
  let held = 0;
  for (let attempt = 0; attempt < 18 && held < 3; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10000));
    const next = await subscription();
    const same = next.plan?.used === last.plan?.used;
    held = same && next.plan?.used !== before.plan.used ? held + 1 : 0;
    last = next;
  }
  return last;
}

async function stockVoice() {
  const voices = await raw('GET', '/v1/voices');
  const stock = (voices.json?.voices ?? []).find(
    (voice) => voice.category === 'premade',
  );
  if (!stock) report(false, 'a stock voice is available', shape(voices));
  return stock;
}

async function readSentences(directory, providerVoiceId) {
  for (const [index, item] of SENTENCES.entries()) {
    const read = await outcome(() =>
      provider.synthesize({
        text: item.text,
        providerVoiceId,
        speed: item.speed,
      }),
    );
    if (read.error) {
      report(false, `reads "${item.text}"`, read.error);
      continue;
    }
    clipsMade += 1;
    const file = `${index + 1}-${item.name}.wav`;
    writeFileSync(join(directory, file), read.value.audio);
    const info = readWavInfo(read.value.audio);
    const seconds = read.value.durationMs / 1000;
    // Spoken Korean runs at roughly 3 to 9 characters a second. Far outside
    // that, the bytes were probably not the 16-bit mono samples we assumed.
    const rate = item.text.length / seconds;
    report(
      info.sampleRate === 24000 && rate > 1.5 && rate < 14,
      `reads "${item.text}"`,
      `${seconds.toFixed(1)} s, ${rate.toFixed(1)} characters a second, took ${read.ms} ms -> ${file}`,
    );
  }
}

async function cloneRun(directory) {
  let sample;
  if (samplePath) {
    sample = readFileSync(samplePath);
    const seconds = readWavInfo(sample).durationMs / 1000;
    note(`sample: your recording, ${seconds.toFixed(1)} s`);
    if (seconds < 5 || seconds > 60) {
      report(false, 'the recording is 5-60 seconds', `${seconds.toFixed(1)} s`);
      return;
    }
  } else {
    const stock = await stockVoice();
    if (!stock) return;
    const made = await outcome(() =>
      provider.synthesize({
        text: SAMPLE_TEXT,
        providerVoiceId: stock.voice_id,
      }),
    );
    if (made.error) {
      report(false, 'a stock voice reads the sample', made.error);
      return;
    }
    clipsMade += 1;
    sample = made.value.audio;
    writeFileSync(join(directory, '0-sample-stock-voice.wav'), sample);
    note(
      `sample: stock voice "${stock.name}", ${(made.value.durationMs / 1000).toFixed(1)} s, took ${made.ms} ms`,
    );
  }

  const cloned = await outcome(() =>
    provider.cloneVoice({
      label: `airang-check-${Date.now()}`,
      sample,
      sampleContentType: 'audio/wav',
    }),
  );
  report(
    !cloned.error,
    'a voice is cloned from the sample',
    cloned.error ?? `${cloned.ms} ms`,
  );
  if (cloned.error) return;
  const { providerVoiceId } = cloned.value;

  try {
    await readSentences(directory, providerVoiceId);
  } finally {
    const removed = await outcome(() => provider.deleteVoice(providerVoiceId));
    report(
      !removed.error,
      'the cloned voice is deleted',
      removed.error ?? `${removed.ms} ms`,
    );
    const listed = await raw('GET', `/v1/voices/${providerVoiceId}`);
    report(
      listed.status !== 200,
      'the deleted voice is gone from the account',
      shape(listed),
    );
    const again = await outcome(() => provider.deleteVoice(providerVoiceId));
    report(
      !again.error,
      'deleting it again counts as already deleted',
      again.error ?? '',
    );
    // ElevenLabs may go on reading in a deleted voice for a while: seen for
    // over a minute after the account stopped listing it. Nothing we send can
    // change that, so this is told, not judged.
    const spoke = await outcome(() =>
      provider.synthesize({ text: AFTER_DELETE_TEXT, providerVoiceId }),
    );
    if (!spoke.error) clipsMade += 1;
    note(
      spoke.error
        ? `asked to read after the deletion, the voice is refused: ${spoke.error}`
        : 'asked to read right after the deletion, the voice still read. ' +
            'ElevenLabs keeps a deleted voice speaking for a while (see docs/elevenlabs.md).',
    );
  }
}

if (providerLog.length) {
  console.log('\n== what the provider logged');
  for (const line of providerLog) console.log(`  ${line}`);
}
const failed = results.filter((result) => !result.ok);
console.log(
  `\n${results.length - failed.length} of ${results.length} checks passed` +
    (failed.length ? `. Failed: ${failed.map((r) => r.name).join('; ')}` : ''),
);
process.exitCode = failed.length ? 1 : 0;
