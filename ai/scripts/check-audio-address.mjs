// Checks, before any story is made, that the backend will take the audio links
// of this AI service: AUDIO_PUBLIC_BASE_URL here against AI_AUDIO_HOSTS there.
// The service checks its own half when it runs (https, default port). Only a
// tool that sees both settings can check that the hosts match.
//
//   npm run check:audio-address
//       reads ai/.env and ../backend/.env
//   node scripts/check-audio-address.mjs --address https://<host>/v1 --hosts <host>[,<host>]
//       checks the values given, without reading a file
//   --backend-env <file>   another backend settings file
//
// Prints addresses and host names only. The two service keys are compared and
// never printed. Exit code 0: fine, 1: a setting has to change, 2: cannot check.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AI_DIR = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};

/** KEY=VALUE lines of a settings file. Missing file: null. */
function readSettings(file) {
  if (!existsSync(file)) return null;
  const values = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

const rulesFile = join(AI_DIR, 'dist', 'audio', 'audio-address.js');
if (!existsSync(rulesFile)) {
  console.error('the AI service is not built: run "npm run build" in ai/');
  process.exit(2);
}
const { audioAddressProblem, audioLinkHost, parseAudioHosts } = await import(
  pathToFileURL(rulesFile).href
);

const aiFile = join(AI_DIR, '.env');
const ai = readSettings(aiFile) ?? {};
const backendFile = resolve(
  option('--backend-env') ?? join(AI_DIR, '..', 'backend', '.env'),
);
const backend =
  option('--hosts') === undefined ? readSettings(backendFile) : null;

// The same order the service follows: the given value, then its default.
const given = option('--address');
const address =
  given ??
  process.env.AUDIO_PUBLIC_BASE_URL ??
  ai.AUDIO_PUBLIC_BASE_URL ??
  `http://localhost:${process.env.PORT ?? ai.PORT ?? 4000}/v1`;
const addressFrom = given
  ? '--address'
  : process.env.AUDIO_PUBLIC_BASE_URL
    ? 'the environment'
    : ai.AUDIO_PUBLIC_BASE_URL
      ? 'ai/.env'
      : 'the default: AUDIO_PUBLIC_BASE_URL is not set';
const hostsText = option('--hosts') ?? backend?.AI_AUDIO_HOSTS;
const hostsFrom = option('--hosts') !== undefined ? '--hosts' : backendFile;

try {
  new URL(address);
} catch {
  console.error(`AUDIO_PUBLIC_BASE_URL is not an address: ${address}`);
  process.exit(1);
}

console.log(
  `AI service  AUDIO_PUBLIC_BASE_URL = ${address}   (${addressFrom})`,
);
console.log(
  hostsText === undefined
    ? `backend     AI_AUDIO_HOSTS        = not read   (${existsSync(backendFile) ? `${backendFile} does not set it` : `${backendFile} does not exist`})`
    : `backend     AI_AUDIO_HOSTS        = ${hostsText || '(empty)'}   (${hostsFrom})`,
);

const problem = audioAddressProblem(
  address,
  hostsText === undefined ? undefined : parseAudioHosts(hostsText),
);
if (problem) {
  console.log(`\nchange a setting before making a story:\n  ${problem}`);
  process.exit(1);
}
if (hostsText === undefined) {
  console.log(
    `\nthe address is fine on this side. Not checked: the backend's AI_AUDIO_HOSTS has to list ${audioLinkHost(address)}.` +
      '\nGive it with --hosts, or point --backend-env at the backend settings file.',
  );
} else {
  console.log("\nok: the backend will take this service's audio links");
}

// Things that stop a story job for other reasons. Said, not counted as a failure.
if (backend) {
  if ((backend.AI_ADAPTER ?? 'disabled') !== 'http') {
    console.log(
      `note: the backend's AI_ADAPTER is ${backend.AI_ADAPTER ?? 'disabled (not set)'}, so it does not call this service. Set AI_ADAPTER=http.`,
    );
  }
  if (backend.AI_API_KEY !== undefined && ai.AI_SERVICE_KEY !== undefined) {
    console.log(
      backend.AI_API_KEY === ai.AI_SERVICE_KEY && ai.AI_SERVICE_KEY !== ''
        ? "note: the backend's AI_API_KEY and this service's AI_SERVICE_KEY match"
        : "note: the backend's AI_API_KEY and this service's AI_SERVICE_KEY differ: the backend will get AUTH_FAILED",
    );
  }
}
console.log(
  'note: the links have to be reachable from the phone as well. A name that does not exist lets a job complete, but nothing can play it.',
);
