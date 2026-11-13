// Runs the real backend and the real AI service side by side and walks one
// family from sign-up to a generated story, using the backend's public API only.
// See docs/backend-integration.md for what it needs and what it proves.
//
//   node scripts/backend-integration.mjs            every scenario
//   node scripts/backend-integration.mjs https      one scenario: https, restart, or local
//   add --verbose to print every response body
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const wanted = args.filter((arg) => !arg.startsWith('--'));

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
async function openSession({ audioBaseUrl, audioHosts, aiEnv = {} }) {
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

  session.registerVoice = async (seconds) => {
    const form = new FormData();
    form.set('purpose', 'voice');
    form.set('idempotencyKey', randomUUID());
    form.set(
      'file',
      new Blob([toneWav(seconds)], { type: 'audio/wav' }),
      'voice.wav',
    );
    const uploaded = await api(
      'POST',
      `/families/${session.familyId}/media`,
      form,
    );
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
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (!['registering', 'pending'].includes(voice.body?.state)) break;
      await sleep(300);
      voice = await api('GET', `/voices/${registered.body.id}`);
    }
    return { uploaded, registered, voice };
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
  session.followJob = async (first, seen = []) => {
    let job = first;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const all = job.body?.sentences ?? [];
      const text = `${job.body?.state} ${all.filter((s) => s.audioUrl).length}/${all.length}`;
      if (seen.at(-1) !== text) seen.push(text);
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
    };
  };

  session.jobLines = () =>
    session.aiLog
      .filter((line) => line.includes('] job j_'))
      .map((line) => line.replace(/^.*job j_[0-9a-f]+: /, ''));

  session.close = async () => {
    await stop(session.backend);
    await stop(session.ai);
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

    // The shortest sample the Android app records.
    const { uploaded, registered, voice } = await session.registerVoice(5);
    report(
      uploaded.status === 201 && registered.status === 202,
      'upload a 5 second sample and register the voice',
      `upload ${uploaded.status}, register ${registered.status}, state ${registered.body?.state}`,
    );
    report(
      voice.body?.state === 'ready',
      'the voice becomes ready',
      `state ${voice.body?.state}, adapterMode ${voice.body?.adapterMode}`,
    );
    session.voiceId = voice.body.id;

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
        const short = await session.registerVoice(2);
        report(
          short.voice.body?.state === 'failed',
          'a 2 second sample is refused',
          `state ${short.voice.body?.state}, errorCode ${short.voice.body?.errorCode}`,
        );
        note(
          'the AI service answers 400 SAMPLE_TOO_SHORT; the backend shows it as INVALID_REQUEST',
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

  local: {
    title: 'audio links on local http (the default of both .env.example files)',
    async run() {
      const session = await openSession({
        audioBaseUrl: `http://localhost:${AI_PORT}/v1`,
        audioHosts: 'localhost',
      });
      try {
        const created = await session.createJob();
        const job = await session.followJob(created);
        report(
          linksOf(job).length === 0 && job.body?.audioReady !== true,
          'the backend refuses local http audio links',
          summarize(job),
        );
        note(
          'expected today: the backend accepts only https links on hosts in AI_AUDIO_HOSTS',
        );
        for (const line of session.jobLines()) {
          note(`AI log: job ${line} (made, then refused by the backend)`);
        }
        const warned = session.aiLog.some((line) =>
          line.includes('AUDIO_PUBLIC_BASE_URL is not https'),
        );
        report(warned, 'the AI service warns about the address when it starts');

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
const chosen = wanted.length ? wanted : Object.keys(SCENARIOS);
for (const key of chosen) {
  if (!SCENARIOS[key]) {
    console.error(`unknown scenario "${key}": use https, restart, or local`);
    process.exit(2);
  }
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
