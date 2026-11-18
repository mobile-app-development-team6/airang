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

await import('../dist/main.js');
