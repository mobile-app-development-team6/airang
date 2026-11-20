// Walks one family from sign-up to a played story on the HOSTED backend and AI
// service, through the backend's public API only. See docs/deployment.md for
// what each step proves.
//
//   node scripts/hosted-check.mjs --sample <file.wav>
//       Spends no characters. Signs up a throwaway account, registers a voice
//       from the recording, and deletes the voice and the account. Holds one
//       voice slot of the AI service's ElevenLabs account while it runs.
//   node scripts/hosted-check.mjs --sample <file.wav> --spend
//       Also casts the shortest published story with that voice, generates it,
//       and plays every link. Spends characters on that ElevenLabs account.
//   --seconds <n>          how much of the recording to upload (default 65;
//                          the backend takes 60-120 seconds of PCM WAV)
//   --max-characters <n>   refuse a story longer than this (default 120)
//
// HOSTED_BACKEND_URL and HOSTED_AI_HOST point it at other servers. When
// ELEVENLABS_API_KEY is in ai/.env or the environment, the account is looked
// at before and after (voices left behind, characters used). The key and the
// account's password are never printed. The voice and the account are deleted
// also when a step fails.
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AI_DIR = fileURLToPath(new URL('..', import.meta.url));

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const samplePath = option('--sample');
const keepSeconds = Number(option('--seconds') ?? 65);
const maxCharacters = Number(option('--max-characters') ?? 120);
const spend = args.includes('--spend');
if (!samplePath || !existsSync(samplePath)) {
  console.error(
    'Give the recording to register: --sample <file.wav> (PCM WAV, 60 seconds or longer).',
  );
  process.exit(1);
}
if (!(keepSeconds > 0) || !(maxCharacters > 0)) {
  console.error('--seconds and --max-characters take a positive number.');
  process.exit(1);
}

/** KEY=value lines of ai/.env. The process environment wins. */
function readSetting(name) {
  if (process.env[name]) return process.env[name];
  const path = join(AI_DIR, '.env');
  if (!existsSync(path)) return undefined;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match?.[1] === name) return match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return undefined;
}

const API = (
  readSetting('HOSTED_BACKEND_URL') ??
  'https://airang-backend-7m7p.onrender.com/api/v1'
).replace(/\/+$/, '');
const AI_HOST = readSetting('HOSTED_AI_HOST') ?? 'airang-ai.onrender.com';
const providerKey = readSetting('ELEVENLABS_API_KEY');

const run = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = join(AI_DIR, '.data', 'hosted-check', run);
mkdirSync(outDir, { recursive: true });
const results = [];
function report(ok, name, detail = '') {
  results.push({ ok, name, detail });
  console.log(
    `${ok ? '  ok  ' : '  FAIL'} ${name}${detail ? ` — ${detail}` : ''}`,
  );
}
const note = (text) => console.log(`  note ${text}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const short = (body) => JSON.stringify(body).slice(0, 200);

/** The first `seconds` of a PCM WAV with the usual 44-byte header. */
function cutWav(bytes, seconds) {
  if (bytes.subarray(36, 40).toString() !== 'data')
    throw new Error('the sample is not a PCM WAV with a 44-byte header');
  const byteRate = bytes.readUInt32LE(28);
  const sampleRate = bytes.readUInt32LE(24);
  const dataSize = Math.min(bytes.readUInt32LE(40), bytes.length - 44);
  const keep = Math.min(dataSize, Math.floor(seconds * byteRate) & ~1);
  const out = Buffer.from(bytes.subarray(0, 44 + keep));
  out.writeUInt32LE(36 + keep, 4);
  out.writeUInt32LE(keep, 40);
  return { bytes: out, seconds: keep / byteRate, sampleRate };
}

/** What the ElevenLabs account holds, or null without a key. */
async function providerAccount() {
  if (!providerKey) return null;
  const headers = { 'xi-api-key': providerKey };
  const subscription = await (
    await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers })
  ).json();
  const voices = await (
    await fetch(
      'https://api.elevenlabs.io/v2/voices?voice_type=personal&page_size=100',
      { headers },
    )
  ).json();
  return {
    used: subscription.character_count,
    limit: subscription.character_limit,
    slots: subscription.voice_slots_used,
    names: (voices.voices ?? []).map((voice) => voice.name),
  };
}
const withoutIds = (names) =>
  names.map((name) => name.replace(/[0-9a-f]{32}/, '<id>')).join(', ') ||
  'none';

const session = { token: null };
const password = randomBytes(24).toString('base64url'); // memory only
async function api(method, path, body) {
  const plain = body === undefined || body instanceof FormData;
  for (let attempt = 0; ; attempt += 1) {
    const startedAt = Date.now();
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...(session.token ? { authorization: `Bearer ${session.token}` } : {}),
        ...(plain ? {} : { 'content-type': 'application/json' }),
      },
      body: plain ? body : JSON.stringify(body),
      // A sleeping backend takes about half a minute to answer the first call.
      signal: AbortSignal.timeout(120_000),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text.slice(0, 300);
    }
    if (response.status === 429 && attempt < 5) {
      await sleep(5000);
      continue;
    }
    return {
      status: response.status,
      body: parsed,
      ms: Date.now() - startedAt,
    };
  }
}

note(`backend ${API}, audio host ${AI_HOST}`);
const before = await providerAccount();
note(
  before
    ? `elevenlabs before: used ${before.used} / ${before.limit}, voices ${before.slots}, personal: ${withoutIds(before.names)}`
    : 'ELEVENLABS_API_KEY is not set: the provider account is not looked at',
);
const sample = cutWav(readFileSync(samplePath), keepSeconds);
note(
  `sample: ${sample.seconds.toFixed(1)} s, ${sample.sampleRate} Hz, ${(sample.bytes.length / 1e6).toFixed(2)} MB`,
);

let voiceId = null;
let jobId = null;
let links = [];
let registered = false;
try {
  let result = await api('POST', '/auth/register', {
    email: `ai-hosted-check-${run.toLowerCase()}@example.test`,
    password,
    displayName: '배포 확인',
  });
  report(
    result.status === 201,
    'sign up',
    `status ${result.status}, ${result.ms} ms${result.status === 201 ? '' : `, ${short(result.body)}`}`,
  );
  if (result.status !== 201) throw new Error('sign up failed');
  registered = true;
  session.token = result.body.accessToken;
  session.userId = result.body.user.id;

  result = await api('POST', '/families', {
    name: '배포 확인 가족',
    idempotencyKey: randomUUID(),
  });
  report(result.status === 201, 'create a family', `status ${result.status}`);
  if (result.status !== 201) throw new Error('no family');
  session.familyId = result.body.id;

  result = await api('POST', `/families/${session.familyId}/children`, {
    nickname: '지우',
    birthDate: '2023-03-04',
    idempotencyKey: randomUUID(),
  });
  report(result.status === 201, 'add a child', `status ${result.status}`);

  // What a story would cost is known before anything is spent.
  const listed = await api('GET', '/stories?limit=50');
  const items = listed.body?.items ?? [];
  note(
    `stories on the backend: status ${listed.status}, ${items.length} published${listed.body?.nextCursor ? ' (more exist)' : ''}`,
  );
  const candidates = [];
  for (const item of items) {
    const detail = await api('GET', `/stories/${item.id}`);
    const sentences = detail.body?.sentences ?? [];
    const characters = sentences.reduce(
      (sum, sentence) => sum + [...(sentence.text ?? '')].length,
      0,
    );
    const roles = (detail.body?.roles ?? []).map((role) => role.roleId);
    note(
      `   ${item.id} "${item.title ?? detail.body?.title ?? ''}": ${sentences.length} sentences, ${characters} characters, roles ${roles.join('/')}`,
    );
    if (sentences.length > 0)
      candidates.push({
        id: item.id,
        characters,
        roles,
        sentences: sentences.length,
      });
  }
  candidates.sort((a, b) => a.characters - b.characters);
  const story = candidates.find((one) => one.characters <= maxCharacters);
  report(
    Boolean(story),
    'a published story within the character limit exists',
    story
      ? `${story.id}, ${story.sentences} sentences, ${story.characters} characters (limit ${maxCharacters})`
      : `${candidates.length} stories with sentences, shortest ${candidates[0]?.characters ?? 'none'} characters (limit ${maxCharacters})`,
  );

  const form = new FormData();
  form.set('purpose', 'voice');
  form.set('idempotencyKey', randomUUID());
  form.set(
    'file',
    new Blob([sample.bytes], { type: 'audio/wav' }),
    'voice.wav',
  );
  const voiceStartedAt = Date.now();
  const uploaded = await api(
    'POST',
    `/families/${session.familyId}/media`,
    form,
  );
  report(
    uploaded.status === 201,
    'upload the sample',
    `status ${uploaded.status}, ${uploaded.ms} ms${uploaded.status === 201 ? '' : `, ${short(uploaded.body)}`}`,
  );
  if (uploaded.status !== 201) throw new Error('upload failed');

  const asked = await api('POST', `/families/${session.familyId}/voices`, {
    sampleMediaId: uploaded.body.id,
    consent: true,
    shareWithFamily: true,
    idempotencyKey: randomUUID(),
  });
  voiceId = asked.body?.id ?? null;
  report(
    asked.status === 202,
    'register the voice',
    `status ${asked.status}, state ${asked.body?.state}, adapterMode ${asked.body?.adapterMode}, ${asked.ms} ms${asked.status === 202 ? '' : `, ${short(asked.body)}`}`,
  );
  if (asked.status !== 202) throw new Error('register failed');

  let voice = asked;
  const voiceStates = [asked.body?.state];
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (
      !['registering', 'pending'].includes(voice.body?.state) &&
      voice.status < 500
    )
      break;
    await sleep(1000);
    voice = await api('GET', `/voices/${voiceId}`);
    const state =
      voice.status >= 400
        ? `http ${voice.status} ${voice.body?.code ?? ''}`
        : voice.body?.state;
    if (voiceStates.at(-1) !== state) voiceStates.push(state);
  }
  report(
    voice.body?.state === 'ready',
    'the voice becomes ready',
    `${voiceStates.join(' -> ')}, adapterMode ${voice.body?.adapterMode}, ${Date.now() - voiceStartedAt} ms after the upload began${voice.body?.errorCode ? `, errorCode ${voice.body.errorCode}` : ''}`,
  );
  if (voice.body?.state !== 'ready') throw new Error('voice not ready');

  const held = await providerAccount();
  if (held)
    report(
      held.names.length === before.names.length + 1,
      'the provider account holds one more voice',
      `personal: ${withoutIds(held.names)}`,
    );

  const again = await api('GET', `/voices/${voiceId}`);
  report(
    again.status === 200 && again.body?.state === 'ready',
    'asking for the voice again still says ready',
    `status ${again.status}, state ${again.body?.state}, ${again.ms} ms`,
  );

  if (!spend) {
    note('no story is generated without --spend');
  } else {
    if (!story)
      throw new Error('no story to generate; stopped after the voice');

    result = await api(
      'PUT',
      `/families/${session.familyId}/stories/${story.id}/casting`,
      {
        version: 0,
        assignments: story.roles.map((roleId) => ({
          roleId,
          memberId: session.userId,
        })),
      },
    );
    report(
      result.status === 200,
      'cast the story',
      `status ${result.status}${result.status === 200 ? '' : `, ${short(result.body)}`}`,
    );
    if (result.status !== 200) throw new Error('casting failed');

    const askedAt = Date.now();
    const created = await api(
      'POST',
      `/families/${session.familyId}/stories/${story.id}/jobs`,
      { idempotencyKey: randomUUID() },
    );
    jobId = created.body?.id ?? null;
    report(
      created.status === 202,
      'create the story job',
      `status ${created.status}, state ${created.body?.state}, ${created.ms} ms${created.status === 202 ? '' : `, ${short(created.body)}`}`,
    );
    if (created.status !== 202) throw new Error('job failed to start');

    let job = created;
    const seen = [];
    let firstLinkMs = null;
    let doneMs = null;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const all = job.body?.sentences ?? [];
      const ready = all.filter((sentence) => sentence.audioUrl).length;
      const text = `${job.body?.state} ${ready}/${all.length}`;
      if (seen.at(-1) !== text) seen.push(text);
      if (ready > 0) firstLinkMs ??= Date.now() - askedAt;
      doneMs = Date.now() - askedAt;
      const pending = all.some((sentence) => sentence.state === 'pending');
      const waiting = ['queued', 'running'].includes(job.body?.state);
      if (job.status >= 300 || job.body?.state === 'failed') break;
      if (!pending && !waiting) break;
      await sleep(1000);
      job = await api('GET', `/story-jobs/${jobId}`);
    }
    const sentences = job.body?.sentences ?? [];
    links = sentences
      .filter((sentence) => sentence.audioUrl)
      .map((sentence) => sentence.audioUrl);
    report(
      job.body?.state === 'completed' &&
        job.body?.audioReady === true &&
        links.length === sentences.length &&
        links.length > 0,
      'the story job completes with a link for every sentence',
      `${seen.join(' -> ')}; audioReady ${job.body?.audioReady}, errorCode ${job.body?.errorCode}, first link after ${firstLinkMs} ms, done after ${doneMs} ms`,
    );

    const first = links[0] ? new URL(links[0]) : null;
    report(
      first?.protocol === 'https:' && first.hostname === AI_HOST,
      'the links point at the hosted AI service over https',
      first
        ? `${first.origin}${first.pathname.replace(/[0-9a-f]{64}/, '<file>')}`
        : 'no link',
    );

    // The phone plays these links directly: no key, no backend in between.
    let played = 0;
    const lengths = [];
    for (const [index, link] of links.entries()) {
      const response = await fetch(link, {
        signal: AbortSignal.timeout(60_000),
      });
      const bytes = Buffer.from(await response.arrayBuffer());
      const wav =
        response.headers.get('content-type') === 'audio/wav' &&
        bytes.subarray(0, 4).toString() === 'RIFF';
      if (response.status === 200 && wav) {
        played += 1;
        writeFileSync(join(outDir, `${index + 1}.wav`), bytes);
        lengths.push(
          `${((bytes.length - 44) / bytes.readUInt32LE(28)).toFixed(1)}s`,
        );
      }
    }
    report(
      played === links.length && played > 0,
      'every link plays as a WAV file without a key',
      `${played}/${links.length}, lengths ${lengths.join(' ')}`,
    );
    note(`clips saved in ${outDir}`);
  }
} catch (error) {
  report(false, 'the walk stopped', error.message);
} finally {
  // Whatever exists is deleted, whether or not the walk got to the end.
  if (voiceId) {
    const result = await api('DELETE', `/voices/${voiceId}`);
    report(
      result.status === 200 && result.body?.state === 'deleted',
      'delete the voice',
      `status ${result.status}, state ${result.body?.state}`,
    );
    if (jobId) {
      const job = await api('GET', `/story-jobs/${jobId}`);
      report(
        job.body?.state === 'invalidated' &&
          (job.body?.sentences ?? []).every((sentence) => !sentence.audioUrl),
        'the backend withdraws the job and its links',
        `state ${job.body?.state}, errorCode ${job.body?.errorCode}`,
      );
    }
    if (links[0]) {
      const gone = await fetch(links[0], {
        signal: AbortSignal.timeout(60_000),
      });
      await gone.body?.cancel();
      report(
        gone.status === 404,
        'the AI service no longer serves the old link',
        `status ${gone.status}`,
      );
    }
  }
  if (registered) {
    const result = await api('DELETE', '/users/me', {
      password,
      confirm: true,
    });
    report(
      result.status === 202 && result.body?.state === 'completed',
      'delete the test account',
      `status ${result.status}, state ${result.body?.state}`,
    );
    const me = await api('GET', '/users/me');
    report(
      me.status === 401,
      'the deleted account can no longer use its token',
      `status ${me.status}`,
    );
  }
  let spent = null;
  if (before) {
    await sleep(3000);
    const after = await providerAccount();
    report(
      after.names.length === before.names.length,
      'no voice is left on the provider account',
      `personal: ${withoutIds(after.names)}, slots ${after.slots}`,
    );
    spent = after.used - before.used;
    // The counter can lag behind the request that used the characters.
    note(
      `elevenlabs after: used ${after.used} / ${after.limit} (this run so far: ${spent})`,
    );
  }
  const failed = results.filter((one) => !one.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  writeFileSync(
    join(outDir, 'result.json'),
    JSON.stringify({ run, results, spent }, null, 2),
  );
  process.exitCode = failed.length > 0 ? 1 : 0;
}
