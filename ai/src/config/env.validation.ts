type Environment = Record<string, unknown>;

/**
 * The backend takes story audio links only when they are https, so an http
 * address lets every story job run and then fail there. Returns what to tell
 * the operator, or null when the address is fine.
 */
export function audioAddressWarning(audioBaseUrl: string): string | null {
  return new URL(audioBaseUrl).protocol === 'https:'
    ? null
    : 'AUDIO_PUBLIC_BASE_URL is not https: the backend will refuse story audio links (INVALID_RESPONSE). See docs/backend-integration.md';
}

export const SERVICE_KEY_MIN_LENGTH = 16;
export const SERVICE_KEY_MIN_LENGTH_PRODUCTION = 32;
export const SERVICE_KEY_MAX_LENGTH = 256;

export function validateEnvironment(env: Environment): Environment {
  const nodeEnv = env.NODE_ENV ?? 'development';
  if (
    typeof nodeEnv !== 'string' ||
    !['development', 'test', 'production'].includes(nodeEnv)
  ) {
    throw new Error('NODE_ENV must be development, test, or production');
  }

  const port = Number(env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  // The key value itself must never appear in an error message.
  const serviceKey = env.AI_SERVICE_KEY;
  if (typeof serviceKey !== 'string' || serviceKey.length === 0) {
    throw new Error('AI_SERVICE_KEY is required');
  }
  if (!/^[\x21-\x7e]+$/.test(serviceKey)) {
    throw new Error('AI_SERVICE_KEY must be printable ASCII without spaces');
  }
  const minLength =
    nodeEnv === 'production'
      ? SERVICE_KEY_MIN_LENGTH_PRODUCTION
      : SERVICE_KEY_MIN_LENGTH;
  if (
    serviceKey.length < minLength ||
    serviceKey.length > SERVICE_KEY_MAX_LENGTH
  ) {
    throw new Error(
      `AI_SERVICE_KEY must be ${minLength}-${SERVICE_KEY_MAX_LENGTH} characters`,
    );
  }

  const voiceProvider = env.VOICE_PROVIDER ?? 'disabled';
  if (
    voiceProvider !== 'disabled' &&
    voiceProvider !== 'mock' &&
    voiceProvider !== 'elevenlabs'
  ) {
    throw new Error('VOICE_PROVIDER must be disabled, mock, or elevenlabs');
  }
  // Mock audio is a placeholder tone and must never be served as a real voice.
  if (voiceProvider === 'mock' && nodeEnv === 'production') {
    throw new Error('VOICE_PROVIDER=mock is not allowed in production');
  }

  // Read only when ElevenLabs is chosen, so a leftover value cannot break another setup.
  const elevenLabs = {
    ELEVENLABS_MODEL: 'eleven_multilingual_v2',
    ELEVENLABS_BASE_URL: 'https://api.elevenlabs.io',
    ELEVENLABS_TIMEOUT_MS: 30000,
  };
  if (voiceProvider === 'elevenlabs') {
    // The key value itself must never appear in an error message.
    const apiKey = env.ELEVENLABS_API_KEY;
    if (typeof apiKey !== 'string' || !/^[\x21-\x7e]{16,256}$/.test(apiKey)) {
      throw new Error(
        'ELEVENLABS_API_KEY is required for VOICE_PROVIDER=elevenlabs: 16-256 printable ASCII characters without spaces',
      );
    }
    const model = env.ELEVENLABS_MODEL ?? elevenLabs.ELEVENLABS_MODEL;
    if (typeof model !== 'string' || !/^[a-z0-9_]{3,64}$/.test(model)) {
      throw new Error(
        'ELEVENLABS_MODEL must be a model id such as eleven_multilingual_v2',
      );
    }
    const baseUrl = env.ELEVENLABS_BASE_URL ?? elevenLabs.ELEVENLABS_BASE_URL;
    let parsed: URL | null = null;
    try {
      parsed = new URL(String(baseUrl));
    } catch {
      // reported below
    }
    // Plain http is for a stand-in server on this machine only: the key travels in a header.
    const local =
      parsed?.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(parsed.hostname) &&
      nodeEnv !== 'production';
    if (
      typeof baseUrl !== 'string' ||
      !parsed ||
      (parsed.protocol !== 'https:' && !local) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      parsed.pathname !== '/'
    ) {
      throw new Error(
        'ELEVENLABS_BASE_URL must be an https origin without a path, such as https://api.elevenlabs.io',
      );
    }
    const timeoutMs = Number(
      env.ELEVENLABS_TIMEOUT_MS ?? elevenLabs.ELEVENLABS_TIMEOUT_MS,
    );
    if (
      !Number.isInteger(timeoutMs) ||
      timeoutMs < 1000 ||
      timeoutMs > 120000
    ) {
      throw new Error(
        'ELEVENLABS_TIMEOUT_MS must be an integer between 1000 and 120000',
      );
    }
    elevenLabs.ELEVENLABS_MODEL = model;
    elevenLabs.ELEVENLABS_BASE_URL = baseUrl;
    elevenLabs.ELEVENLABS_TIMEOUT_MS = timeoutMs;
  }

  const storyWriter = env.STORY_WRITER ?? 'disabled';
  if (storyWriter !== 'disabled' && storyWriter !== 'mock') {
    throw new Error('STORY_WRITER must be disabled or mock');
  }
  // The mock repeats one fixed story and must never pass for a real model.
  if (storyWriter === 'mock' && nodeEnv === 'production') {
    throw new Error('STORY_WRITER=mock is not allowed in production');
  }

  const databasePath = env.AI_DATABASE_PATH ?? '.data/ai.sqlite';
  if (typeof databasePath !== 'string' || !databasePath.trim()) {
    throw new Error('AI_DATABASE_PATH must be a file path or :memory:');
  }

  const integer = (
    name: string,
    fallback: number,
    min: number,
    max: number,
  ) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`${name} must be an integer between ${min} and ${max}`);
    }
    return value;
  };
  // The Android app records 5 to 60 seconds, so anything stricter fails in the app.
  const sampleMinSeconds = integer('VOICE_SAMPLE_MIN_SECONDS', 5, 1, 300);
  const sampleMaxSeconds = integer('VOICE_SAMPLE_MAX_SECONDS', 120, 1, 300);
  if (sampleMinSeconds > sampleMaxSeconds) {
    throw new Error(
      'VOICE_SAMPLE_MIN_SECONDS must not exceed VOICE_SAMPLE_MAX_SECONDS',
    );
  }
  // The backend gives up on a request after 5 seconds, so the answer must come sooner.
  const registerWaitMs = integer('VOICE_REGISTER_WAIT_MS', 3000, 0, 4500);

  const audioDirectory = env.AI_AUDIO_DIR ?? '.data/audio';
  if (typeof audioDirectory !== 'string' || !audioDirectory.trim()) {
    throw new Error('AI_AUDIO_DIR must be a folder path');
  }

  // Where players reach GET /v1/audio/:file from outside this machine.
  const audioBaseUrl =
    env.AUDIO_PUBLIC_BASE_URL ?? `http://localhost:${port}/v1`;
  let parsedAudioBaseUrl: URL | null = null;
  try {
    parsedAudioBaseUrl = new URL(String(audioBaseUrl));
  } catch {
    // reported below
  }
  if (
    typeof audioBaseUrl !== 'string' ||
    !parsedAudioBaseUrl ||
    !['http:', 'https:'].includes(parsedAudioBaseUrl.protocol) ||
    parsedAudioBaseUrl.username ||
    parsedAudioBaseUrl.password ||
    parsedAudioBaseUrl.search ||
    parsedAudioBaseUrl.hash
  ) {
    throw new Error(
      'AUDIO_PUBLIC_BASE_URL must be an http(s) URL without credentials, query, or fragment',
    );
  }
  if (nodeEnv === 'production' && parsedAudioBaseUrl.protocol !== 'https:') {
    throw new Error('AUDIO_PUBLIC_BASE_URL must use https in production');
  }
  const audioUrlTtlSeconds = integer('AUDIO_URL_TTL_SECONDS', 300, 30, 3600);
  const ttsConcurrency = integer('TTS_CONCURRENCY', 3, 1, 10);
  const ttsRetryBaseMs = integer('TTS_RETRY_BASE_MS', 1000, 0, 10000);
  // Like VOICE_REGISTER_WAIT_MS: the answer must reach the backend within its 5 seconds.
  const jobSubmitWaitMs = integer('JOB_SUBMIT_WAIT_MS', 1000, 0, 4500);
  // Only the mock reads this: a real provider is as slow as it is.
  const mockSynthesisDelayMs = integer('MOCK_SYNTHESIS_DELAY_MS', 0, 0, 10000);

  // After this the template is shown. The backend itself waits 5 seconds at most.
  const storyWriterTimeoutMs = integer(
    'STORY_WRITER_TIMEOUT_MS',
    3000,
    100,
    4500,
  );

  return {
    ...env,
    NODE_ENV: nodeEnv,
    PORT: port,
    VOICE_PROVIDER: voiceProvider,
    ...elevenLabs,
    MOCK_SYNTHESIS_DELAY_MS: mockSynthesisDelayMs,
    STORY_WRITER: storyWriter,
    STORY_WRITER_TIMEOUT_MS: storyWriterTimeoutMs,
    AI_AUDIO_DIR: audioDirectory,
    AUDIO_PUBLIC_BASE_URL: audioBaseUrl,
    AUDIO_URL_TTL_SECONDS: audioUrlTtlSeconds,
    TTS_CONCURRENCY: ttsConcurrency,
    TTS_RETRY_BASE_MS: ttsRetryBaseMs,
    JOB_SUBMIT_WAIT_MS: jobSubmitWaitMs,
    AI_DATABASE_PATH: databasePath,
    VOICE_SAMPLE_MIN_SECONDS: sampleMinSeconds,
    VOICE_SAMPLE_MAX_SECONDS: sampleMaxSeconds,
    VOICE_REGISTER_WAIT_MS: registerWaitMs,
  };
}
