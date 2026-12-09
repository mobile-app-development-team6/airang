/**
 * The backend takes a story audio link only when it is https, on the default
 * port, and on a host listed in its AI_AUDIO_HOSTS (backend/docs/ai-contract.md).
 * Anything else fails the whole job there with INVALID_RESPONSE, after every
 * sentence has been made and, with a real provider, paid for.
 */

/**
 * Audio is served at /v1/audio/<file> and nowhere else, so the public address
 * has to end with /v1. Without it every sentence is made and every link
 * answers 404, and none of the other checks notices: the host, the scheme and
 * the port are all as the backend wants them.
 */
export function audioPathProblem(audioBaseUrl: string): string | null {
  const url = new URL(audioBaseUrl);
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '/v1' || path.endsWith('/v1')) return null;
  return (
    `AUDIO_PUBLIC_BASE_URL is ${url.origin}${path}, which does not end with /v1. ` +
    'Audio is served under /v1/audio, so every link made from this address would answer 404. ' +
    `Set AUDIO_PUBLIC_BASE_URL to ${url.origin}${path}/v1.`
  );
}

/** The host that every audio link of this service carries. */
export function audioLinkHost(audioBaseUrl: string): string {
  return new URL(audioBaseUrl).hostname;
}

/**
 * What is wrong with the audio address, in words that name the setting to
 * change. Null when the backend will take the links.
 *
 * @param backendAudioHosts the backend's AI_AUDIO_HOSTS, when the caller can
 *   see it. This service cannot, so it checks the first two rules only.
 */
export function audioAddressProblem(
  audioBaseUrl: string,
  backendAudioHosts?: readonly string[],
): string | null {
  const pathProblem = audioPathProblem(audioBaseUrl);
  if (pathProblem) return pathProblem;
  const url = new URL(audioBaseUrl);
  if (url.protocol !== 'https:') {
    return (
      `AUDIO_PUBLIC_BASE_URL is ${url.origin}, which is not https. ` +
      'The backend takes story audio links over https only. ' +
      "Set AUDIO_PUBLIC_BASE_URL to an https address whose host is in the backend's AI_AUDIO_HOSTS."
    );
  }
  // The URL parser drops :443 from an https address, so any port left is another one.
  if (url.port) {
    return (
      `AUDIO_PUBLIC_BASE_URL is ${url.origin}, which uses port ${url.port}. ` +
      'The backend takes story audio links on the default https port only. ' +
      'Remove the port from AUDIO_PUBLIC_BASE_URL and serve the address on 443.'
    );
  }
  if (backendAudioHosts && !backendAudioHosts.includes(url.hostname)) {
    const listed = backendAudioHosts.length
      ? backendAudioHosts.join(', ')
      : 'empty';
    return (
      `The backend's AI_AUDIO_HOSTS (${listed}) does not list ${url.hostname}, the host of AUDIO_PUBLIC_BASE_URL. ` +
      `Add ${url.hostname} to the backend's AI_AUDIO_HOSTS, or change AUDIO_PUBLIC_BASE_URL to a listed host.`
    );
  }
  return null;
}

/** How the backend reads AI_AUDIO_HOSTS (backend/src/ai/ai.module.ts). */
export function parseAudioHosts(value: string): string[] {
  return value
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);
}
