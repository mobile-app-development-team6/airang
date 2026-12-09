import { audioPathProblem } from '../audio/audio-address.js';
import {
  OPENAI_DEFAULT_BASE_URL,
  OPENAI_DEFAULT_MODEL,
  OPENAI_DEFAULT_REASONING_EFFORT,
  OPENAI_REASONING_EFFORTS,
} from '../short-stories/openai-story-writer.js';

type Environment = Record<string, unknown>;

/**
 * True for the address of an outside service we send a key to: an https origin
 * with nothing after the host. Plain http is for a stand-in server on this
 * machine only, and never in production, because the key travels in a header.
 */
function isVendorOrigin(baseUrl: unknown, nodeEnv: unknown): boolean {
  if (typeof baseUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return false;
  }
  const local =
    parsed.protocol === 'http:' &&
    ['localhost', '127.0.0.1'].includes(parsed.hostname) &&
    nodeEnv !== 'production';
  return (
    (parsed.protocol === 'https:' || local) &&
    !parsed.username &&
    !parsed.password &&
    !parsed.search &&
    !parsed.hash &&
    parsed.pathname === '/'
  );
}

/**
 * A whole number written in plain digits. An env file line such as
 * `TTS_RETRY_BASE_MS=` leaves an empty value, which means "not set": Number('')
 * is 0, and a retry that does not wait is not what an empty line asks for.
 * Number() also reads 0x40 and 1e3, which nobody means in a settings file.
 */
function wholeNumber(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number') return value;
  const text = String(value).trim();
  if (text === '') return fallback;
  return /^-?\d{1,15}$/.test(text) ? Number(text) : Number.NaN;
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

  const port = wholeNumber(env.PORT, 4000);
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
    ELEVENLABS_MODEL: 'eleven_v4_turbo',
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
        'ELEVENLABS_MODEL must be a model id such as eleven_v4_turbo',
      );
    }
    const baseUrl = env.ELEVENLABS_BASE_URL ?? elevenLabs.ELEVENLABS_BASE_URL;
    if (typeof baseUrl !== 'string' || !isVendorOrigin(baseUrl, nodeEnv)) {
      throw new Error(
        'ELEVENLABS_BASE_URL must be an https origin without a path, such as https://api.elevenlabs.io',
      );
    }
    const timeoutMs = wholeNumber(
      env.ELEVENLABS_TIMEOUT_MS,
      elevenLabs.ELEVENLABS_TIMEOUT_MS,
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
  if (
    storyWriter !== 'disabled' &&
    storyWriter !== 'mock' &&
    storyWriter !== 'openai'
  ) {
    throw new Error('STORY_WRITER must be disabled, mock, or openai');
  }
  // The mock repeats one fixed story and must never pass for a real model.
  if (storyWriter === 'mock' && nodeEnv === 'production') {
    throw new Error('STORY_WRITER=mock is not allowed in production');
  }

  // Read only when OpenAI is chosen, so a leftover value cannot break another setup.
  const openAi = {
    OPENAI_MODEL: OPENAI_DEFAULT_MODEL,
    OPENAI_BASE_URL: OPENAI_DEFAULT_BASE_URL,
    OPENAI_REASONING_EFFORT: OPENAI_DEFAULT_REASONING_EFFORT as string,
  };
  if (storyWriter === 'openai') {
    // The key value itself must never appear in an error message.
    const apiKey = env.OPENAI_API_KEY;
    if (typeof apiKey !== 'string' || !/^[\x21-\x7e]{20,512}$/.test(apiKey)) {
      throw new Error(
        'OPENAI_API_KEY is required for STORY_WRITER=openai: 20-512 printable ASCII characters without spaces',
      );
    }
    const model = env.OPENAI_MODEL ?? openAi.OPENAI_MODEL;
    if (
      typeof model !== 'string' ||
      !/^[a-z0-9][a-z0-9._:-]{1,63}$/.test(model)
    ) {
      throw new Error(
        `OPENAI_MODEL must be a model id such as ${OPENAI_DEFAULT_MODEL}`,
      );
    }
    const baseUrl = env.OPENAI_BASE_URL ?? openAi.OPENAI_BASE_URL;
    if (typeof baseUrl !== 'string' || !isVendorOrigin(baseUrl, nodeEnv)) {
      throw new Error(
        'OPENAI_BASE_URL must be an https origin without a path, such as https://api.openai.com',
      );
    }
    const effort =
      env.OPENAI_REASONING_EFFORT ?? openAi.OPENAI_REASONING_EFFORT;
    if (
      typeof effort !== 'string' ||
      !(OPENAI_REASONING_EFFORTS as readonly string[]).includes(effort)
    ) {
      throw new Error(
        `OPENAI_REASONING_EFFORT must be one of ${OPENAI_REASONING_EFFORTS.join(', ')}`,
      );
    }
    openAi.OPENAI_MODEL = model;
    openAi.OPENAI_BASE_URL = baseUrl;
    openAi.OPENAI_REASONING_EFFORT = effort;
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
    const value = wholeNumber(env[name], fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`${name} must be an integer between ${min} and ${max}`);
    }
    return value;
  };
  // Voice enrollment requires a minute or more (docs/elevenlabs.md).
  const sampleMinSeconds = integer('VOICE_SAMPLE_MIN_SECONDS', 60, 1, 300);
  const sampleMaxSeconds = integer('VOICE_SAMPLE_MAX_SECONDS', 120, 1, 300);
  if (sampleMinSeconds > sampleMaxSeconds) {
    throw new Error(
      'VOICE_SAMPLE_MIN_SECONDS must not exceed VOICE_SAMPLE_MAX_SECONDS',
    );
  }
  // The backend gives up on a request after 5 seconds, and that time also covers
  // the upload of the sample. A minute-long sample has never been cloned within
  // 3 seconds, so a long wait only spends the backend's time (docs/voices.md).
  const registerWaitMs = integer('VOICE_REGISTER_WAIT_MS', 1000, 0, 4500);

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
  // Refused at the start, whatever else is allowed: with the wrong path a
  // story is made in full and not one of its links can be opened.
  const pathProblem = audioPathProblem(audioBaseUrl);
  if (pathProblem) throw new Error(pathProblem);
  // Story jobs are refused while the backend would refuse their links
  // (src/audio/audio-address.ts). This turns that off, for using the service
  // without the backend.
  const allowLocalAudioLinks = env.ALLOW_LOCAL_AUDIO_LINKS ?? 'false';
  if (allowLocalAudioLinks !== 'true' && allowLocalAudioLinks !== 'false') {
    throw new Error('ALLOW_LOCAL_AUDIO_LINKS must be true or false');
  }
  if (allowLocalAudioLinks === 'true' && nodeEnv === 'production') {
    throw new Error('ALLOW_LOCAL_AUDIO_LINKS is not allowed in production');
  }
  // false on a host that starts with an empty database every time. A voice
  // that is not on record may then still exist at the provider this service
  // normally runs with, so the mock and the disabled provider, which cannot
  // be asked, answer "cannot tell" (503) and not "no such voice" (404).
  // scripts/start-hosted.mjs sets it on Render.
  const voiceRecordsDurable = env.VOICE_RECORDS_DURABLE ?? 'true';
  if (voiceRecordsDurable !== 'true' && voiceRecordsDurable !== 'false') {
    throw new Error('VOICE_RECORDS_DURABLE must be true or false');
  }
  // 0 is off. A free host stops a service after 15 minutes without a request,
  // so anything longer would not keep it awake.
  const keepAwakeMinutes = integer('KEEP_AWAKE_MINUTES', 0, 0, 14);
  const audioUrlTtlSeconds = integer('AUDIO_URL_TTL_SECONDS', 300, 30, 3600);
  const ttsConcurrency = integer('TTS_CONCURRENCY', 3, 1, 10);
  const ttsRetryBaseMs = integer('TTS_RETRY_BASE_MS', 1000, 0, 10000);
  // Like VOICE_REGISTER_WAIT_MS: the answer must reach the backend within its 5 seconds.
  const jobSubmitWaitMs = integer('JOB_SUBMIT_WAIT_MS', 1000, 0, 4500);
  // Only the mock reads this: a real provider is as slow as it is.
  const mockSynthesisDelayMs = integer('MOCK_SYNTHESIS_DELAY_MS', 0, 0, 10000);
  // Only the mock reads this: sentences holding the text fail, to rehearse a
  // story that is only partly made.
  const mockFailText = env.MOCK_FAIL_TEXT ?? '';
  if (typeof mockFailText !== 'string' || mockFailText.length > 200) {
    throw new Error('MOCK_FAIL_TEXT must be at most 200 characters');
  }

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
    MOCK_FAIL_TEXT: mockFailText,
    STORY_WRITER: storyWriter,
    ...openAi,
    STORY_WRITER_TIMEOUT_MS: storyWriterTimeoutMs,
    AI_AUDIO_DIR: audioDirectory,
    AUDIO_PUBLIC_BASE_URL: audioBaseUrl,
    ALLOW_LOCAL_AUDIO_LINKS: allowLocalAudioLinks === 'true',
    KEEP_AWAKE_MINUTES: keepAwakeMinutes,
    AUDIO_URL_TTL_SECONDS: audioUrlTtlSeconds,
    TTS_CONCURRENCY: ttsConcurrency,
    TTS_RETRY_BASE_MS: ttsRetryBaseMs,
    JOB_SUBMIT_WAIT_MS: jobSubmitWaitMs,
    AI_DATABASE_PATH: databasePath,
    VOICE_SAMPLE_MIN_SECONDS: sampleMinSeconds,
    VOICE_SAMPLE_MAX_SECONDS: sampleMaxSeconds,
    VOICE_REGISTER_WAIT_MS: registerWaitMs,
    VOICE_RECORDS_DURABLE: voiceRecordsDurable === 'true',
  };
}
