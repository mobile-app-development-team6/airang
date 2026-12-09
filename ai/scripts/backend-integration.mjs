// Runs the real backend and the real AI service side by side and walks one
// family from sign-up to a generated story, using the backend's public API only.
// See docs/backend-integration.md for what it needs and what it proves.
//
//   node scripts/backend-integration.mjs            the six mock scenarios
//   node scripts/backend-integration.mjs https      one scenario: https, restart, wipe,
//                                                   local, partial, or expiry
//   node scripts/backend-integration.mjs real --spend --sample <file.wav>
//       The same walk with ElevenLabs as the voice provider. It clones the
//       sample, reads the story in that voice, and deletes the voice again.
//       Spends characters and holds one voice slot while it runs. Never part
//       of a run without a scenario name.
//       --max-characters <n>   refuse to spend more than this (default 200)
//   add --verbose to print every response body
//   add --examples to print the job states of the partial and expiry scenarios
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AI_DIR = fileURLToPath(new URL('..', import.meta.url));
const BACKEND_DIR = resolve(
  process.env.BACKEND_DIR ?? join(AI_DIR, '..', 'backend'),
);
const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://airang:local-test-only@127.0.0.1:55432/airang_test';
const AI_PORT = Number(process.env.AI_PORT ?? 4877);
const BACKEND_PORT = Number(process.env.BACKEND_PORT ?? 3987);
const AI_ORIGIN = `http://127.0.0.1:${AI_PORT}`;
const API = `http://127.0.0.1:${BACKEND_PORT}/api/v1`;
/** A name that resolves nowhere: the backend only checks the shape of the link. */
const HTTPS_AUDIO_HOST = 'audio.airang.test';
/** The seeded story "작은 곰의 노란 우산" (backend/src/content/catalog-seed.ts). */
const STORY_ID = '20000000-0000-4000-8000-000000000001';
const STORY_ROLES = ['narrator', 'bear', 'rabbit'];
/** Its four sentences, as seeded. A real provider charges by these characters. */
const STORY_SENTENCES = [
  '작은 곰이 노란 우산을 들고 길을 나섰어요.',
  '나도 함께 걸어도 될까?',
  '물론이지. 우리 천천히 같이 가자.',
  '우산 아래 두 친구의 발걸음이 나란해졌어요.',
];
// The AI service reads the same variable, so a stand-in server serves both.
const ELEVENLABS = (
  process.env.ELEVENLABS_BASE_URL ?? 'https://api.elevenlabs.io'
).replace(/\/+$/, '');

const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const spend = args.includes('--spend');
const showExamples = args.includes('--examples');
const VALUE_OPTIONS = ['--sample', '--max-characters'];
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const samplePath = option('--sample');
const maxCharacters = Number(option('--max-characters') ?? 200);
const wanted = args.filter(
  (arg, at) =>
    !arg.startsWith('--') && !VALUE_OPTIONS.includes(args[at - 1] ?? ''),
);

const results = [];
function report(ok, name, detail = '') {
  results.push({ ok, name });
  console.log(
    `${ok ? '  ok  ' : '  FAIL'} ${name}${detail ? ` — ${detail}` : ''}`,
  );
}
const note = (text) => console.log(`  note ${text}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** PCM 16-bit mono WAV holding a quiet tone. Not a voice. */
function toneWav(seconds, sampleRate = 16000) {
  const samples = seconds * sampleRate;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.sin((2 * Math.PI * 220 * index) / sampleRate) * 6000;
    buffer.writeInt16LE(Math.round(value), 44 + index * 2);
  }
  return buffer;
}

/** Length and format of a PCM WAV file, or null when it is not one. */
function wavInfo(bytes) {
  if (
    bytes.length < 44 ||
    bytes.subarray(0, 4).toString() !== 'RIFF' ||
    bytes.subarray(8, 12).toString() !== 'WAVE'
  ) {
    return null;
  }
  let at = 12;
  let byteRate = 0;
  let sampleRate = 0;
  while (at + 8 <= bytes.length) {
    const id = bytes.subarray(at, at + 4).toString();
    const size = bytes.readUInt32LE(at + 4);
    if (id === 'fmt ') {
      sampleRate = bytes.readUInt32LE(at + 12);
      byteRate = bytes.readUInt32LE(at + 16);
    }
    if (id === 'data' && byteRate > 0) {
      const length = Math.min(size, bytes.length - at - 8);
      return { seconds: length / byteRate, sampleRate };
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** ELEVENLABS_API_KEY from the process or ai/.env. Never printed. */
function elevenLabsKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  const file = join(AI_DIR, '.env');
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*ELEVENLABS_API_KEY\s*=\s*(.*?)\s*$/.exec(line);
    if (match) return match[1].replace(/^(['"])(.*)\1$/, '$2');
  }
  return undefined;
}

/** What the ElevenLabs account holds right now. Reading it costs nothing. */
async function elevenLabsAccount(apiKey) {
  const get = async (path) => {
    const response = await fetch(`${ELEVENLABS}${path}`, {
      headers: { 'xi-api-key': apiKey },
      signal: AbortSignal.timeout(30000),
    });
    return response.ok ? response.json() : null;
  };
  const plan = await get('/v1/user/subscription');
  const voices = await get('/v1/voices');
  if (!plan || !voices) return null;
  return {
    tier: plan.tier,
    canClone: plan.can_use_instant_voice_cloning === true,
    used: plan.character_count,
    left: plan.character_limit - plan.character_count,
    slotsUsed: plan.voice_slots_used,
    slotLimit: plan.voice_limit,
    cloned: (voices.voices ?? [])
      .filter((voice) => voice.category === 'cloned')
      .map((voice) => voice.voice_id),
    /** The name each cloned voice carries, by its id. */
    clonedNames: new Map(
      (voices.voices ?? [])
        .filter((voice) => voice.category === 'cloned')
        .map((voice) => [voice.voice_id, String(voice.name ?? '')]),
    ),
  };
}

function start(label, cwd, env, lines) {
  const child = spawn(process.execPath, ['dist/main.js'], {
    cwd,
    env: { ...process.env, NO_COLOR: '1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const keep = (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (line.trim()) lines.push(line.trimEnd());
    }
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  child.exited = new Promise((done) => child.once('exit', done));
  child.label = label;
  return child;
}

async function waitFor(child, url, lines) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
    await sleep(200);
  }
  throw new Error(
    `${child.label} did not start:\n${lines.slice(-15).join('\n')}`,
  );
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await child.exited;
}

/**
 * Both servers plus one signed-up parent whose voice is ready and cast in
 * every role of the story. Each scenario starts from here.
 */
async function openSession({
  audioBaseUrl,
  audioHosts,
  aiEnv = {},
  backendEnv = {},
  sample,
  patience = 1,
  onVoiceLabels,
}) {
  const serviceKey = randomBytes(24).toString('hex');
  const password = randomBytes(12).toString('hex');
  const run = randomBytes(4).toString('hex');
  const directory = mkdtempSync(join(tmpdir(), 'airang-integration-'));
  const mediaRoot = `.data/ai-integration-${run}`;
  const session = { aiLog: [], backendLog: [], token: null };

  session.startAi = async () => {
    session.ai = start(
      'AI service',
      AI_DIR,
      {
        NODE_ENV: 'development',
        PORT: String(AI_PORT),
        AI_SERVICE_KEY: serviceKey,
        VOICE_PROVIDER: 'mock',
        AI_DATABASE_PATH: join(directory, 'ai.sqlite'),
        AI_AUDIO_DIR: join(directory, 'audio'),
        AUDIO_PUBLIC_BASE_URL: audioBaseUrl,
        ...aiEnv,
      },
      session.aiLog,
    );
    await waitFor(session.ai, `${AI_ORIGIN}/v1/health`, session.aiLog);
  };
  session.stopAi = () => stop(session.ai);
  /**
   * What a host without a disk does to the AI service on every restart: its
   * jobs and its audio are gone, and nothing says so. The voices are kept
   * here, because a real provider gives them back by their name
   * (src/voices/voice-recovery.ts) and the mock, which keeps none, cannot.
   */
  session.wipeAi = () => {
    const db = new DatabaseSync(join(directory, 'ai.sqlite'));
    try {
      db.exec(
        'DELETE FROM story_job_sentences; DELETE FROM story_jobs; DELETE FROM audio_cache;',
      );
    } finally {
      db.close();
    }
    rmSync(join(directory, 'audio'), { recursive: true, force: true });
  };
  /**
   * The names this run's voices carry at the provider: "airang-" and the id
   * the AI service gave the voice (src/voices/voice-recovery.ts).
   */
  session.voiceLabels = () => {
    const path = join(directory, 'ai.sqlite');
    if (!existsSync(path)) return [];
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db
        .prepare('SELECT voice_id FROM voices')
        .all()
        .map((row) => `airang-${row.voice_id}`);
    } finally {
      db.close();
    }
  };
  /** What the AI service says about itself, asked with the key the backend uses. */
  session.aiStatus = async () => {
    const response = await fetch(`${AI_ORIGIN}/v1/status`, {
      headers: { authorization: `Bearer ${serviceKey}` },
    });
    return response.ok ? response.json() : null;
  };

  /** Asks the AI service directly, as the backend would. */
  session.askAi = async (method, path, body) => {
    const response = await fetch(`${AI_ORIGIN}/v1/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${serviceKey}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  session.api = async (method, path, body) => {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...(session.token ? { authorization: `Bearer ${session.token}` } : {}),
        ...(body instanceof FormData || body === undefined
          ? {}
          : { 'content-type': 'application/json' }),
      },
      body:
        body === undefined || body instanceof FormData
          ? body
          : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (verbose) {
      console.log(`       ${method} ${path} -> ${response.status}`);
      console.log(`       ${JSON.stringify(parsed)?.slice(0, 1200)}`);
    }
    return { status: response.status, body: parsed };
  };
  const { api } = session;

  /** Takes a length in seconds for a tone, or the bytes of a recording. */
  session.registerVoice = async (secondsOrSample) => {
    const bytes = Buffer.isBuffer(secondsOrSample)
      ? secondsOrSample
      : toneWav(secondsOrSample);
    const form = new FormData();
    form.set('purpose', 'voice');
    form.set('idempotencyKey', randomUUID());
    form.set('file', new Blob([bytes], { type: 'audio/wav' }), 'voice.wav');
    const startedAt = Date.now();
    const uploaded = await api(
      'POST',
      `/families/${session.familyId}/media`,
      form,
    );
    // The backend refuses a recording it will not pass on; nothing to register.
    if (uploaded.status !== 201) {
      return { uploaded, registered: uploaded, voice: uploaded, ms: 0 };
    }
    const registered = await api(
      'POST',
      `/families/${session.familyId}/voices`,
      {
        sampleMediaId: uploaded.body?.id,
        consent: true,
        shareWithFamily: true,
        idempotencyKey: randomUUID(),
      },
    );
    // Ask again while the backend is still waiting for the AI service, as the app would.
    let voice = registered;
    for (let attempt = 0; attempt < 40 * patience; attempt += 1) {
      if (!['registering', 'pending'].includes(voice.body?.state)) break;
      await sleep(300);
      voice = await api('GET', `/voices/${registered.body.id}`);
    }
    return { uploaded, registered, voice, ms: Date.now() - startedAt };
  };

  session.createJob = () =>
    api('POST', `/families/${session.familyId}/stories/${STORY_ID}/jobs`, {
      idempotencyKey: randomUUID(),
    });

  /**
   * Follows a job until no sentence is pending. The backend says "partial" as
   * soon as some sentences are ready, also while others are still being made,
   * so only the sentences tell when the job is done.
   */
  session.followJob = async (first, seen = [], times = {}) => {
    let job = first;
    const startedAt = times.askedAt ?? Date.now();
    for (let attempt = 0; attempt < 60 * patience; attempt += 1) {
      const all = job.body?.sentences ?? [];
      const ready = all.filter((s) => s.audioUrl).length;
      const text = `${job.body?.state} ${ready}/${all.length}`;
      if (seen.at(-1) !== text) seen.push(text);
      if (ready > 0) times.firstLinkMs ??= Date.now() - startedAt;
      times.doneMs = Date.now() - startedAt;
      const pending = all.some((s) => s.state === 'pending');
      const waiting = ['queued', 'running'].includes(job.body?.state);
      if (job.status >= 300 || job.body?.state === 'failed') break;
      if (!pending && !waiting) break;
      await sleep(300);
      job = await api('GET', `/story-jobs/${first.body.id}`);
    }
    return job;
  };

  /** Fetches a link the way a player would, from wherever the AI service really is. */
  session.play = async (link) => {
    const url = new URL(link);
    const response = await fetch(`${AI_ORIGIN}${url.pathname}${url.search}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    return {
      status: response.status,
      wav:
        response.headers.get('content-type') === 'audio/wav' &&
        bytes.subarray(0, 4).toString() === 'RIFF',
      bytes,
    };
  };

  session.jobLines = () =>
    session.aiLog
      .filter((line) => line.includes('] job j_'))
      .map((line) => line.replace(/^.*job j_[0-9a-f]+: /, ''));

  session.close = async () => {
    await stop(session.backend);
    await stop(session.ai);
    try {
      // Before the folder goes: afterwards nothing says which voices were ours.
      onVoiceLabels?.(session.voiceLabels());
    } catch {
      // No database was written, so no voice was registered.
    }
    rmSync(directory, { recursive: true, force: true });
    const media = resolve(BACKEND_DIR, mediaRoot);
    if (media.startsWith(resolve(BACKEND_DIR, '.data') + sep)) {
      rmSync(media, { recursive: true, force: true });
    }
  };

  /** Deleting the account removes everything the run stored in the database. */
  session.deleteAccount = async () => {
    const result = await api('DELETE', '/users/me', {
      password,
      confirm: true,
    });
    report(
      result.status === 202 && result.body?.state === 'completed',
      'delete the account',
      `status ${result.status}, state ${result.body?.state}`,
    );
  };

  try {
    await session.startAi();
    session.backend = start(
      'backend',
      BACKEND_DIR,
      {
        NODE_ENV: 'development',
        PORT: String(BACKEND_PORT),
        DATABASE_URL,
        DATABASE_SSL: 'false',
        AI_ADAPTER: 'http',
        AI_BASE_URL: `${AI_ORIGIN}/v1/`,
        AI_API_KEY: serviceKey,
        AI_AUDIO_HOSTS: audioHosts,
        AI_ALLOW_LOCAL_HTTP: 'true',
        MEDIA_ROOT: mediaRoot,
        SWAGGER_ENABLED: 'false',
        PUBLIC_SHARING_ENABLED: 'false',
        ...backendEnv,
      },
      session.backendLog,
    );
    await waitFor(session.backend, `${API}/health`, session.backendLog);
    report(true, 'both servers started');

    let result = await api('POST', '/auth/register', {
      email: `ai-integration-${run}@example.test`,
      password,
      displayName: '연동 확인',
    });
    report(result.status === 201, 'sign up', `status ${result.status}`);
    session.token = result.body.accessToken;
    session.userId = result.body.user.id;

    result = await api('POST', '/families', {
      name: '연동 확인 가족',
      idempotencyKey: randomUUID(),
    });
    report(result.status === 201, 'create a family', `status ${result.status}`);
    session.familyId = result.body.id;

    result = await api('POST', `/families/${session.familyId}/children`, {
      nickname: '지우',
      birthDate: '2023-03-04',
      idempotencyKey: randomUUID(),
    });
    report(result.status === 201, 'add a child', `status ${result.status}`);

    // Without a recording: a tone of the shortest length the Android app records.
    const { uploaded, registered, voice, ms } = await session.registerVoice(
      sample ?? 60,
    );
    // Known before anything can fail, so that the voice can always be deleted.
    session.voiceId = registered.body?.id;
    report(
      uploaded.status === 201 && registered.status === 202,
      sample
        ? 'upload the sample and register the voice'
        : 'upload a 60 second sample and register the voice',
      `upload ${uploaded.status}, register ${registered.status}, state ${registered.body?.state}`,
    );
    report(
      voice.body?.state === 'ready',
      'the voice becomes ready',
      `state ${voice.body?.state}, adapterMode ${voice.body?.adapterMode}` +
        (sample ? `, ${ms} ms after the upload began` : '') +
        (voice.body?.errorCode ? `, errorCode ${voice.body.errorCode}` : ''),
    );
    session.voiceReady = voice.body?.state === 'ready';

    result = await api(
      'PUT',
      `/families/${session.familyId}/stories/${STORY_ID}/casting`,
      {
        version: 0,
        assignments: STORY_ROLES.map((roleId) => ({
          roleId,
          memberId: session.userId,
        })),
      },
    );
    report(result.status === 200, 'cast the story', `status ${result.status}`);
    return session;
  } catch (error) {
    await session.close();
    throw error;
  }
}

const summarize = (job) => {
  const all = job.body?.sentences ?? [];
  return `state ${job.body?.state}, errorCode ${job.body?.errorCode}, audioReady ${job.body?.audioReady}, ${all.filter((s) => s.audioUrl).length}/${all.length} links`;
};
const linksOf = (job) =>
  (job.body?.sentences ?? []).filter((s) => s.audioUrl).map((s) => s.audioUrl);
const sentencesOf = (job) =>
  (job.body?.sentences ?? [])
    .map(
      (s) =>
        `${s.sentenceId} ${s.state}${s.errorCode ? ` ${s.errorCode}` : ''}`,
    )
    .join(', ');

/**
 * With --examples: prints a response body as the other parts would receive it,
 * for the hand-over document. File names and signatures are cut short.
 */
function example(title, body) {
  if (!showExamples) return;
  const text = JSON.stringify(body, null, 2)
    .replace(/[0-9a-f]{64}(\.wav|\.mp3)/g, '<file>$1')
    .replace(/signature=[A-Za-z0-9_-]+/g, 'signature=<signature>');
  console.log(`  example: ${title}\n${text.replace(/^/gm, '    ')}`);
}

/** The rules the AI service itself uses (src/audio/audio-address.ts). */
const addressRules = () =>
  import(pathToFileURL(join(AI_DIR, 'dist', 'audio', 'audio-address.js')).href);

const SCENARIOS = {
  https: {
    title: 'audio links on an https host the backend allows',
    async run() {
      const session = await openSession({
        audioBaseUrl: `https://${HTTPS_AUDIO_HOST}/v1`,
        audioHosts: HTTPS_AUDIO_HOST,
        // Answer "not ready yet" at once and take a while per sentence, like a
        // real provider, so that the backend has to ask again.
        aiEnv: {
          VOICE_REGISTER_WAIT_MS: '0',
          JOB_SUBMIT_WAIT_MS: '0',
          MOCK_SYNTHESIS_DELAY_MS: '700',
        },
      });
      try {
        const { api } = session;
        const created = await session.createJob();
        report(
          created.status === 202,
          'create the story job',
          `status ${created.status}, state ${created.body?.state}`,
        );
        const seen = [];
        const job = await session.followJob(created, seen);
        report(
          job.body?.state === 'completed' && job.body?.audioReady === true,
          'the story job completes with a link for every sentence',
          summarize(job),
        );
        report(
          seen.length > 1 && seen[0].startsWith('queued'),
          'the backend follows the job by asking the AI service again',
          seen.join(' -> '),
        );
        report(
          seen.some((text) => /^partial [1-9]/.test(text)),
          'the first sentences can be played before the job is finished',
          'state "partial" with links while other sentences are pending',
        );

        const links = linksOf(job);
        const first = links[0] ? new URL(links[0]) : null;
        report(
          first?.protocol === 'https:' && first.hostname === HTTPS_AUDIO_HOST,
          'the links point at the configured audio address',
          first
            ? `${first.origin}${first.pathname.replace(/[0-9a-f]{64}/, '<file>')}`
            : '',
        );
        let played = 0;
        for (const link of links) {
          const audio = await session.play(link);
          if (audio.status === 200 && audio.wav) played += 1;
        }
        report(
          played === links.length && played > 0,
          'every link returns a WAV file from the AI service, without a key',
          `${played}/${links.length}`,
        );

        const again = await session.createJob();
        report(
          again.body?.id === job.body?.id && session.jobLines().length === 1,
          'asking for the same story again reuses the job',
          `same job ${again.body?.id === job.body?.id}, jobs the AI service ran: ${session.jobLines().length}`,
        );

        let result = await api('DELETE', `/voices/${session.voiceId}`);
        report(
          result.status === 200 && result.body?.state === 'deleted',
          'delete the voice',
          `status ${result.status}, state ${result.body?.state}`,
        );
        result = await api('GET', `/story-jobs/${job.body.id}`);
        report(
          result.body?.state === 'invalidated' &&
            (result.body?.sentences ?? []).every((s) => !s.audioUrl),
          'the backend withdraws the job and its links',
          `state ${result.body?.state}, errorCode ${result.body?.errorCode}`,
        );
        const gone = await session.play(links[0]);
        report(
          gone.status === 404,
          'the AI service no longer serves the old link',
          `status ${gone.status}`,
        );

        // The first voice had to go before another could be registered.
        const short = await session.registerVoice(59);
        report(
          short.uploaded.status === 400 &&
            short.uploaded.body?.code === 'SAMPLE_TOO_SHORT',
          'a 59 second sample is refused at the upload',
          `status ${short.uploaded.status}, code ${short.uploaded.body?.code}`,
        );
        note(
          'the backend refuses it before the AI service is asked; the AI service has the same limit',
        );

        await session.deleteAccount();
        for (const line of session.jobLines()) note(`AI log: job ${line}`);
      } finally {
        await session.close();
      }
    },
  },

  restart: {
    title: 'the AI service restarts in the middle of a story',
    async run() {
      const session = await openSession({
        audioBaseUrl: `https://${HTTPS_AUDIO_HOST}/v1`,
        audioHosts: HTTPS_AUDIO_HOST,
        // Three sentences at a time: the fourth is still being made at 2 seconds.
        aiEnv: { JOB_SUBMIT_WAIT_MS: '0', MOCK_SYNTHESIS_DELAY_MS: '1500' },
      });
      try {
        const { api } = session;
        const created = await session.createJob();
        report(
          created.status === 202,
          'create the story job',
          `status ${created.status}, state ${created.body?.state}`,
        );
        await sleep(2000);
        await session.stopAi();
        await session.startAi();
        report(
          true,
          'restart the AI service while the last sentence is being made',
        );

        let job = await session.followJob(
          await api('GET', `/story-jobs/${created.body.id}`),
        );
        const failed = (job.body?.sentences ?? []).filter(
          (s) => s.state === 'failed',
        );
        report(
          job.body?.state === 'partial' && failed.length === 1,
          'the backend sees the finished sentences and the interrupted one',
          `${summarize(job)}, failed: ${failed.map((s) => `${s.sentenceId} ${s.errorCode}`).join(', ')}`,
        );

        const retried = await api(
          'POST',
          `/story-jobs/${created.body.id}/retry`,
          { idempotencyKey: randomUUID() },
        );
        report(
          retried.status === 202,
          'ask the backend to retry',
          `status ${retried.status}, state ${retried.body?.state}`,
        );
        job = await session.followJob(retried);
        report(
          job.body?.state === 'completed' && job.body?.audioReady === true,
          'the retry completes the story',
          summarize(job),
        );
        const lines = session.jobLines();
        report(
          lines.at(-1)?.startsWith('1 sentences, 1 generated') === true,
          'the retry made only the sentence that was missing',
          lines.at(-1) ?? 'no job line',
        );
        let played = 0;
        for (const link of linksOf(job)) {
          const audio = await session.play(link);
          if (audio.status === 200 && audio.wav) played += 1;
        }
        report(
          played === 4,
          'every link returns a WAV file, also for sentences made before the restart',
          `${played}/4`,
        );

        const result = await api('DELETE', `/voices/${session.voiceId}`);
        report(
          result.status === 200,
          'delete the voice',
          `status ${result.status}, state ${result.body?.state}`,
        );
        await session.deleteAccount();
      } finally {
        await session.close();
      }
    },
  },

  wipe: {
    title:
      'the AI service comes back without its jobs and audio, as after a restart on a host without a disk',
    async run() {
      const session = await openSession({
        audioBaseUrl: `https://${HTTPS_AUDIO_HOST}/v1`,
        audioHosts: HTTPS_AUDIO_HOST,
        // Slow enough that the job is still being made when the service goes.
        aiEnv: { JOB_SUBMIT_WAIT_MS: '0', MOCK_SYNTHESIS_DELAY_MS: '1500' },
      });
      try {
        const { api } = session;
        const created = await session.createJob();
        report(
          created.status === 202,
          'create the story job',
          `status ${created.status}, state ${created.body?.state}`,
        );
        await sleep(500);
        await session.stopAi();
        session.wipeAi();
        await session.startAi();
        report(
          true,
          'restart the AI service with its job records and audio gone',
        );

        const lost = await session.followJob(
          await api('GET', `/story-jobs/${created.body.id}`),
        );
        note(`the job that was lost, as the app reads it: ${summarize(lost)}`);
        report(
          lost.status === 200 &&
            (lost.body?.sentences ?? []).every(
              (s) => !s.audioUrl || s.state === 'completed',
            ),
          'the backend still answers for the job, without a link to audio that is gone',
          `status ${lost.status}, ${sentencesOf(lost)}`,
        );
        // Every link it hands out has to open: the audio of before is gone.
        let dead = 0;
        for (const link of linksOf(lost)) {
          const audio = await session.play(link);
          if (audio.status !== 200 || !audio.wav) dead += 1;
        }
        report(dead === 0, 'no link of that job is dead', `${dead} dead`);

        // Either way has to lead to the story: the backend makes the lost job
        // again by itself, or the app asks again (the same cast and voice, a
        // new key) and gets a new job. Neither happened before the backend's
        // fix: the dead job came back for every request (QA 2026-11-22, BE-01).
        const remade =
          lost.body?.state === 'completed' && lost.body?.audioReady === true;
        const second = remade ? null : await session.createJob();
        const made = second ? await session.followJob(second) : lost;
        report(
          remade ||
            (second.status === 202 && second.body?.id !== created.body.id),
          'the story is not stuck: the lost job is made again, or asking again starts a new one',
          remade
            ? 'the backend made the lost job again by itself'
            : `asked again: status ${second.status}, ${second.body?.id === created.body.id ? 'the same dead job came back' : 'a new job id'}, state ${second.body?.state}`,
        );
        report(
          made.body?.state === 'completed' && made.body?.audioReady === true,
          'the story completes after the loss',
          `${summarize(made)}; ${sentencesOf(made)}`,
        );
        let played = 0;
        for (const link of linksOf(made)) {
          const audio = await session.play(link);
          if (audio.status === 200 && audio.wav) played += 1;
        }
        report(played === 4, 'every link returns a WAV file', `${played}/4`);

        const result = await api('DELETE', `/voices/${session.voiceId}`);
        report(
          result.status === 200,
          'delete the voice',
          `status ${result.status}, state ${result.body?.state}`,
        );
        await session.deleteAccount();
      } finally {
        await session.close();
      }
    },
  },

  local: {
    title: 'an audio address the backend would refuse: local http (QA Q34)',
    async run() {
      // What the service uses when AUDIO_PUBLIC_BASE_URL is not set.
      const audioBaseUrl = `http://localhost:${AI_PORT}/v1`;
      const session = await openSession({
        audioBaseUrl,
        audioHosts: 'localhost',
      });
      try {
        const warned = session.aiLog.some((line) =>
          line.includes('Story jobs are refused until then'),
        );
        report(warned, 'the AI service warns about the address when it starts');
        const status = await session.aiStatus();
        report(
          status?.audioLinks?.storyJobs === 'refused' &&
            String(status?.audioLinks?.problem).includes(
              'AUDIO_PUBLIC_BASE_URL',
            ),
          'its status says beforehand that story jobs are refused and which setting to change',
          `storyJobs ${status?.audioLinks?.storyJobs}, host ${status?.audioLinks?.host}`,
        );
        note(`status: ${status?.audioLinks?.problem}`);

        const created = await session.createJob();
        const job = await session.followJob(created);
        report(
          job.body?.state === 'failed' && linksOf(job).length === 0,
          'the story job fails at the backend, without links',
          summarize(job),
        );
        report(
          session.jobLines().length === 0,
          'the AI service made no sentence',
          `jobs the AI service ran: ${session.jobLines().length}`,
        );
        const refusals = session.aiLog.filter((line) =>
          line.includes('story job refused before any sentence was made'),
        );
        report(
          refusals.length > 0 && refusals[0].includes('AUDIO_PUBLIC_BASE_URL'),
          'the AI service logs each refusal with the setting to change',
          `${refusals.length} refusals for one job (the backend asks three times)`,
        );
        const direct = await session.askAi('POST', 'story-jobs', {
          familyId: 'family-1',
          storyId: 'story-1',
          idempotencyKey: 'address-check-1',
          sentences: [
            { sentenceId: 's1', text: STORY_SENTENCES[0], voiceId: 'v_any' },
          ],
        });
        report(
          direct.status === 503 &&
            direct.body?.code === 'AUDIO_ADDRESS_NOT_USABLE' &&
            String(direct.body?.message).includes('AUDIO_PUBLIC_BASE_URL'),
          'asked directly, the AI service answers with the reason',
          `status ${direct.status}, code ${direct.body?.code}`,
        );

        // The half the AI service cannot see: the backend's list of hosts.
        const rules = await addressRules();
        const mismatch = rules.audioAddressProblem(
          `https://${HTTPS_AUDIO_HOST}/v1`,
          rules.parseAudioHosts('audio.example.invalid'),
        );
        report(
          String(mismatch).includes("backend's AI_AUDIO_HOSTS") &&
            rules.audioAddressProblem(
              `https://${HTTPS_AUDIO_HOST}/v1`,
              rules.parseAudioHosts(HTTPS_AUDIO_HOST),
            ) === null,
          'the pair check finds a host the backend does not list, and passes a matching pair',
          mismatch ?? 'no problem found',
        );

        const result = await session.api(
          'DELETE',
          `/voices/${session.voiceId}`,
        );
        report(
          result.status === 200,
          'delete the voice',
          `status ${result.status}, state ${result.body?.state}`,
        );
        await session.deleteAccount();
      } finally {
        await session.close();
      }
    },
  },

  partial: {
    title: 'the first sentence fails and the others are made (QA Q13)',
    async run() {
      const session = await openSession({
        audioBaseUrl: `https://${HTTPS_AUDIO_HOST}/v1`,
        audioHosts: HTTPS_AUDIO_HOST,
        // The mock fails every sentence that holds this text: the first one.
        aiEnv: { MOCK_FAIL_TEXT: STORY_SENTENCES[0].slice(0, 5) },
      });
      try {
        const { api } = session;
        const created = await session.createJob();
        const job = await session.followJob(created);
        const sentences = job.body?.sentences ?? [];
        report(
          job.body?.state === 'partial' &&
            job.body?.audioReady === false &&
            sentences[0]?.state === 'failed' &&
            !sentences[0]?.audioUrl &&
            sentences.length === 4 &&
            sentences
              .slice(1)
              .every((s) => s.state === 'completed' && s.audioUrl),
          'the job ends partial: the first sentence failed, the others have links',
          `${summarize(job)}; ${sentencesOf(job)}`,
        );
        example(
          'first sentence failed, the others made — GET /api/v1/story-jobs/:id',
          job.body,
        );
        const second = sentences[1]?.audioUrl
          ? await session.play(sentences[1].audioUrl)
          : null;
        report(
          second?.status === 200 && second.wav === true,
          'the second sentence plays',
          `status ${second?.status}`,
        );

        const retried = await api(
          'POST',
          `/story-jobs/${created.body.id}/retry`,
          { idempotencyKey: randomUUID() },
        );
        const after = await session.followJob(retried);
        report(
          retried.status === 202 &&
            after.body?.state === 'partial' &&
            after.body?.sentences?.[0]?.state === 'failed' &&
            linksOf(after).length === 3,
          'a retry asks for the failed sentence only, and keeps the three that were made',
          `retry status ${retried.status}; ${summarize(after)}; ${sentencesOf(after)}`,
        );
        for (const line of session.jobLines()) note(`AI log: job ${line}`);

        const result = await api('DELETE', `/voices/${session.voiceId}`);
        report(
          result.status === 200,
          'delete the voice',
          `status ${result.status}, state ${result.body?.state}`,
        );
        await session.deleteAccount();
      } finally {
        await session.close();
      }
    },
  },

  expiry: {
    title: 'the links expire and the story is asked for again (QA Q25)',
    async run() {
      // The shortest both sides accept. The shorter of the two decides.
      const session = await openSession({
        audioBaseUrl: `https://${HTTPS_AUDIO_HOST}/v1`,
        audioHosts: HTTPS_AUDIO_HOST,
        aiEnv: { AUDIO_URL_TTL_SECONDS: '30' },
        backendEnv: { AI_AUDIO_CACHE_TTL_SECONDS: '30' },
      });
      try {
        const { api } = session;
        const created = await session.createJob();
        const job = await session.followJob(created);
        const links = linksOf(job);
        const ends = (job.body?.sentences ?? []).map((s) =>
          Date.parse(s.expiresAt),
        );
        const lastEnd = Math.max(...ends);
        report(
          job.body?.state === 'completed' &&
            links.length === 4 &&
            Number.isFinite(lastEnd) &&
            lastEnd - Date.now() <= 30000,
          'the story is made, with links that expire within 30 seconds',
          `${summarize(job)}, last link expires in ${Math.round((lastEnd - Date.now()) / 1000)} s`,
        );
        example(
          'made, links still valid — GET /api/v1/story-jobs/:id',
          job.body,
        );
        const before = await session.play(links[1]);
        report(
          before.status === 200 && before.wav === true,
          'the second sentence plays while its link is valid',
          `status ${before.status}`,
        );

        await sleep(Math.max(0, lastEnd - Date.now()) + 1500);
        const expired = await api('GET', `/story-jobs/${job.body.id}`);
        report(
          expired.body?.state === 'invalidated' &&
            expired.body?.errorCode === 'CACHE_EXPIRED' &&
            linksOf(expired).length === 0,
          'after that the backend withdraws the job and every link',
          summarize(expired),
        );
        example('expired — GET /api/v1/story-jobs/:id', expired.body);
        const old = await session.play(links[1]);
        report(
          old.status === 403,
          'the AI service refuses the old link',
          `status ${old.status}`,
        );

        const again = await session.createJob();
        const remade = await session.followJob(again);
        report(
          again.status === 202 &&
            remade.body?.id !== job.body?.id &&
            remade.body?.state === 'completed' &&
            linksOf(remade).length === 4,
          'asking for the story again gives a new job with new links',
          `new job ${remade.body?.id !== job.body?.id}; ${summarize(remade)}`,
        );
        example(
          'asked again after expiry — GET /api/v1/story-jobs/:id',
          remade.body,
        );
        const lines = session.jobLines();
        report(
          lines
            .at(-1)
            ?.startsWith(
              '4 sentences, 0 generated (0 characters), 4 from cache',
            ) === true,
          'the AI service reads nothing again: every sentence comes from its cache',
          lines.at(-1) ?? 'no job line',
        );
        const after = await session.play(linksOf(remade)[1]);
        report(
          after.status === 200 && after.bytes.equals(before.bytes),
          'the same sentence plays again, with the same audio',
          `status ${after.status}, same bytes ${after.bytes.equals(before.bytes)}`,
        );

        const result = await api('DELETE', `/voices/${session.voiceId}`);
        report(
          result.status === 200,
          'delete the voice',
          `status ${result.status}, state ${result.body?.state}`,
        );
        await session.deleteAccount();
      } finally {
        await session.close();
      }
    },
  },

  real: {
    title: 'ElevenLabs as the voice provider (spends characters)',
    explicit: true,
    async run() {
      const apiKey = elevenLabsKey();
      if (!spend) {
        note(
          'skipped: add --spend to run it. It clones a voice and spends characters.',
        );
        return;
      }
      if (!apiKey) {
        report(false, 'ELEVENLABS_API_KEY is set', 'put it in ai/.env');
        return;
      }
      if (!samplePath || !existsSync(samplePath)) {
        report(
          false,
          'a sample is given',
          '--sample <file.wav>, 60 to 120 seconds of speech',
        );
        return;
      }
      const sample = readFileSync(samplePath);
      const recording = wavInfo(sample);
      if (!recording || recording.seconds < 60 || recording.seconds > 120) {
        report(
          false,
          'the sample is a PCM WAV of 60 to 120 seconds',
          recording ? `${recording.seconds.toFixed(1)} s` : 'not a WAV file',
        );
        return;
      }
      const planned = STORY_SENTENCES.join('').length;
      const before = await elevenLabsAccount(apiKey);
      if (!before) {
        report(false, 'the ElevenLabs account can be read');
        return;
      }
      note(
        `ElevenLabs plan ${before.tier}: ${before.left} characters left, voice slots ${before.slotsUsed} of ${before.slotLimit}`,
      );
      note(
        `plan: ${planned} characters for ${STORY_SENTENCES.length} sentences, limit ${maxCharacters}; sample ${recording.seconds.toFixed(1)} s`,
      );
      const refusal = !before.canClone
        ? 'the plan cannot clone a voice'
        : before.slotsUsed >= before.slotLimit
          ? 'no voice slot is free'
          : planned > maxCharacters
            ? `${planned} characters is over --max-characters ${maxCharacters}`
            : planned > before.left
              ? 'not enough characters left'
              : null;
      if (refusal) {
        report(false, 'the account can run this', refusal);
        return;
      }

      let session;
      // The names of this run's voices at ElevenLabs, known once the session
      // closes. The deployed server uses the same account, and a voice someone
      // registers there while this runs is not ours to delete.
      const mine = new Set();
      try {
        session = await openSession({
          audioBaseUrl: `https://${HTTPS_AUDIO_HOST}/v1`,
          audioHosts: HTTPS_AUDIO_HOST,
          aiEnv: { VOICE_PROVIDER: 'elevenlabs', ELEVENLABS_API_KEY: apiKey },
          sample,
          patience: 5,
          onVoiceLabels: (labels) => labels.forEach((label) => mine.add(label)),
        });
        const { api } = session;
        const status = await session.aiStatus();
        report(
          status?.voiceProvider === 'elevenlabs' && status.simulated === false,
          'the AI service runs with the real provider',
          `voiceProvider ${status?.voiceProvider}, simulated ${status?.simulated}`,
        );
        if (!session.voiceReady) return;

        // Timed from the request, which is when a parent would start waiting.
        const times = { askedAt: Date.now() };
        const created = await session.createJob();
        const answeredMs = Date.now() - times.askedAt;
        report(
          created.status === 202,
          'create the story job',
          `status ${created.status}, state ${created.body?.state}`,
        );
        const seen = [];
        const job = await session.followJob(created, seen, times);
        report(
          job.body?.state === 'completed' && job.body?.audioReady === true,
          'the story job completes with a link for every sentence',
          `${summarize(job)}; ${seen.join(' -> ')}`,
        );
        note(
          `from the request: answered after ${answeredMs} ms, first link after ${times.firstLinkMs ?? '-'} ms, all sentences after ${times.doneMs} ms`,
        );

        const directory = join(
          AI_DIR,
          '.data',
          'backend-integration',
          new Date().toISOString().replace(/[:.]/g, '-'),
        );
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, '0-sample.wav'), sample);
        const links = linksOf(job);
        let spoken = 0;
        for (const [at, link] of links.entries()) {
          const audio = await session.play(link);
          const clip = audio.wav ? wavInfo(audio.bytes) : null;
          if (!clip) continue;
          const text = STORY_SENTENCES[at] ?? '';
          writeFileSync(join(directory, `${at + 1}.wav`), audio.bytes);
          const rate = text.length / clip.seconds;
          // Spoken Korean runs at roughly 3 to 9 characters a second.
          if (rate > 1.5 && rate < 14) spoken += 1;
          note(
            `sentence ${at + 1}: ${clip.seconds.toFixed(1)} s for ${text.length} characters, ${clip.sampleRate} Hz`,
          );
        }
        report(
          spoken === STORY_SENTENCES.length,
          'every link returns a clip as long as its sentence would take to say',
          `${spoken}/${links.length}`,
        );
        note(`listen to the clips in ${directory}`);

        const again = await session.createJob();
        report(
          again.body?.id === job.body?.id && session.jobLines().length === 1,
          'asking for the same story again reuses the job, and pays nothing',
          `same job ${again.body?.id === job.body?.id}, jobs the AI service ran: ${session.jobLines().length}`,
        );

        let result = await api('DELETE', `/voices/${session.voiceId}`);
        session.voiceDeleted = result.status === 200;
        report(
          result.status === 200 && result.body?.state === 'deleted',
          'delete the voice',
          `status ${result.status}, state ${result.body?.state}`,
        );
        result = await api('GET', `/story-jobs/${job.body.id}`);
        report(
          result.body?.state === 'invalidated' &&
            (result.body?.sentences ?? []).every((s) => !s.audioUrl),
          'the backend withdraws the job and its links',
          `state ${result.body?.state}, errorCode ${result.body?.errorCode}`,
        );
        if (links[0]) {
          const gone = await session.play(links[0]);
          report(
            gone.status === 404,
            'the AI service no longer serves the old link',
            `status ${gone.status}`,
          );
        }
        await session.deleteAccount();
        for (const line of session.jobLines()) note(`AI log: job ${line}`);
      } finally {
        if (session) {
          // The voice costs a slot for as long as it exists, so it goes even
          // when a step above failed.
          if (session.voiceId && !session.voiceDeleted) {
            await session
              .api('DELETE', `/voices/${session.voiceId}`)
              .catch(() => null);
          }
          for (const line of session.aiLog) {
            if (line.includes('elevenlabs ')) {
              note(`AI log: ${line.replace(/^.*?(elevenlabs )/, '$1')}`);
            }
          }
          await session.close();
        }
        // Whatever the servers did, no voice of this run may stay behind.
        let after = await elevenLabsAccount(apiKey);
        const appeared = (after?.cloned ?? []).filter(
          (id) => !before.cloned.includes(id),
        );
        const left = appeared.filter((id) =>
          mine.has(after.clonedNames.get(id)),
        );
        const others = appeared.length - left.length;
        if (others > 0) {
          note(
            `${others} voice(s) appeared at ElevenLabs during the run under another name and were left alone: another server uses this account`,
          );
        }
        for (const id of left) {
          await fetch(`${ELEVENLABS}/v1/voices/${id}`, {
            method: 'DELETE',
            headers: { 'xi-api-key': apiKey },
          }).catch(() => null);
        }
        report(
          left.length === 0,
          'no voice of this run is left at ElevenLabs',
          left.length ? `${left.length} left behind, now deleted here` : '',
        );
        // The account count moves about a minute late and in steps.
        let held = 0;
        for (let attempt = 0; attempt < 18 && held < 3; attempt += 1) {
          await sleep(10000);
          const next = await elevenLabsAccount(apiKey);
          held =
            next &&
            after &&
            next.used === after.used &&
            next.used !== before.used
              ? held + 1
              : 0;
          after = next ?? after;
        }
        if (after) {
          note(
            `characters the account counted for this run: ${after.used - before.used}; voice slots ${after.slotsUsed} of ${after.slotLimit}`,
          );
          report(
            after.slotsUsed === before.slotsUsed,
            'the voice slot is free again',
            `${after.slotsUsed} of ${after.slotLimit}`,
          );
        }
      }
    },
  },
};

for (const [name, directory] of [
  ['AI service', AI_DIR],
  ['backend', BACKEND_DIR],
]) {
  if (!existsSync(join(directory, 'dist', 'main.js'))) {
    console.error(`${name} is not built: run "npm run build" in ${directory}`);
    process.exit(2);
  }
}
// A scenario that costs money runs only when it is asked for by name.
const chosen = wanted.length
  ? wanted
  : Object.keys(SCENARIOS).filter((key) => !SCENARIOS[key].explicit);
for (const key of chosen) {
  if (!SCENARIOS[key]) {
    console.error(
      `unknown scenario "${key}": use ${Object.keys(SCENARIOS).join(', ')}`,
    );
    process.exit(2);
  }
}
if (!Number.isInteger(maxCharacters) || maxCharacters < 1) {
  console.error('--max-characters must be a positive whole number');
  process.exit(2);
}
for (const key of chosen) {
  console.log(`\n== ${key}: ${SCENARIOS[key].title}`);
  try {
    await SCENARIOS[key].run();
  } catch (error) {
    report(
      false,
      'the scenario ran to the end',
      String(error?.message ?? error),
    );
  }
}
const failed = results.filter((result) => !result.ok);
console.log(
  `\n${results.length - failed.length} of ${results.length} checks passed`,
);
process.exit(failed.length ? 1 : 0);
