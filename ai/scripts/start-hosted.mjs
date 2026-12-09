// Starts the built service on a host that gives it a public address.
//
// Players fetch story audio straight from this service, so it has to know its
// own public address (AUDIO_PUBLIC_BASE_URL). On Render that address exists
// only once the service has been created, and Render passes it to the process
// as RENDER_EXTERNAL_URL. Setting AUDIO_PUBLIC_BASE_URL by hand still wins.
// See docs/deployment.md.
const given = process.env.AUDIO_PUBLIC_BASE_URL;
const external = process.env.RENDER_EXTERNAL_URL;
if (!given && external) {
  process.env.AUDIO_PUBLIC_BASE_URL = `${external.replace(/\/+$/, '')}/v1`;
}

const address = process.env.AUDIO_PUBLIC_BASE_URL;
if (address) {
  // What the backend has to be given. Addresses only: no key is printed.
  let host = '(not a URL)';
  try {
    host = new URL(address).host;
  } catch {
    // The service itself refuses to start on a malformed address.
  }
  console.log(
    `audio address ${address} (${given ? 'set by hand' : 'from RENDER_EXTERNAL_URL'}); ` +
      `backend settings: AI_BASE_URL=${address.replace(/\/+$/, '')}/ AI_AUDIO_HOSTS=${host}`,
  );
}

// Render's free plan gives the service an empty disk on every start, so a
// voice that is not on record here may still exist at the provider. This makes
// the mock and the disabled provider answer "cannot tell" instead of "no such
// voice" (src/voices/voice-recovery.ts). Setting it by hand still wins, for a
// service that was given a disk.
if (process.env.RENDER && process.env.VOICE_RECORDS_DURABLE === undefined) {
  process.env.VOICE_RECORDS_DURABLE = 'false';
  console.log(
    'voice records: not kept across restarts (VOICE_RECORDS_DURABLE=false)',
  );
}

await import('../dist/main.js');
