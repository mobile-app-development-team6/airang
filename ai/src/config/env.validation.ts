type Environment = Record<string, unknown>;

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
  if (voiceProvider !== 'disabled' && voiceProvider !== 'mock') {
    throw new Error('VOICE_PROVIDER must be disabled or mock');
  }
  // Mock audio is a placeholder tone and must never be served as a real voice.
  if (voiceProvider === 'mock' && nodeEnv === 'production') {
    throw new Error('VOICE_PROVIDER=mock is not allowed in production');
  }

  return {
    ...env,
    NODE_ENV: nodeEnv,
    PORT: port,
    VOICE_PROVIDER: voiceProvider,
  };
}
