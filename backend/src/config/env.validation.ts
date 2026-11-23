type Environment = Record<string, unknown>;
import { authSettings } from '../auth/auth.settings.js';
import {
  AI_REGISTER_TIMEOUT_MS,
  AI_RETRIES,
  AI_RETRY_BASE_MS,
  AI_TIMEOUT_MS,
} from '../ai/http-ai.adapter.js';

/** An optional whole number. Unset or empty means the default, never zero. */
function integer(
  env: Environment,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\d+$/.test(raw.trim())
        ? Number(raw.trim())
        : NaN;
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  return value;
}

export function validateEnvironment(env: Environment): Environment {
  const nodeEnv = env.NODE_ENV ?? 'development';
  if (
    typeof nodeEnv !== 'string' ||
    !['development', 'test', 'production'].includes(nodeEnv)
  ) {
    throw new Error('NODE_ENV must be development, test, or production');
  }

  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const corsOrigins = env.CORS_ORIGINS ?? '';
  if (typeof corsOrigins !== 'string') {
    throw new Error('CORS_ORIGINS must be a comma-separated string');
  }
  for (const origin of corsOrigins.split(',').filter(Boolean)) {
    const value = origin.trim();
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value) {
        throw new Error();
      }
    } catch {
      throw new Error(`CORS_ORIGINS contains an invalid origin: ${value}`);
    }
  }

  const swaggerSetting = env.SWAGGER_ENABLED;
  authSettings({ ...env, NODE_ENV: nodeEnv });
  if (
    env.PUBLIC_SHARING_ENABLED !== undefined &&
    env.PUBLIC_SHARING_ENABLED !== 'true' &&
    env.PUBLIC_SHARING_ENABLED !== 'false'
  )
    throw new Error('PUBLIC_SHARING_ENABLED must be true or false');
  if (
    swaggerSetting !== undefined &&
    swaggerSetting !== 'true' &&
    swaggerSetting !== 'false'
  ) {
    throw new Error('SWAGGER_ENABLED must be true or false');
  }

  const aiTimeout = integer(env, 'AI_TIMEOUT_MS', AI_TIMEOUT_MS, 100, 60000);
  for (const name of ['KAKAO_REST_API_KEY']) {
    if (
      env[name] !== undefined &&
      (typeof env[name] !== 'string' || /[\r\n]/.test(env[name] as string))
    )
      throw new Error(`${name} must be a single-line string`);
  }

  return {
    ...env,
    NODE_ENV: nodeEnv,
    PORT: port,
    CORS_ORIGINS: corsOrigins,
    TRUST_PROXY: integer(env, 'TRUST_PROXY', 0, 0, 5),
    TRANSIT_TIMEOUT_MS: integer(env, 'TRANSIT_TIMEOUT_MS', 3000, 100, 10000),
    TRANSIT_SEARCH_TIMEOUT_MS: integer(
      env,
      'TRANSIT_SEARCH_TIMEOUT_MS',
      15000,
      100,
      60000,
    ),
    TRANSIT_DAILY_CALL_LIMIT: integer(
      env,
      'TRANSIT_DAILY_CALL_LIMIT',
      900,
      1,
      1000,
    ),
    TRANSIT_SEARCH_DAILY_CALL_LIMIT: integer(
      env,
      'TRANSIT_SEARCH_DAILY_CALL_LIMIT',
      3000,
      1,
      100000,
    ),
    TRANSIT_USER_SEARCHES_PER_MINUTE: integer(
      env,
      'TRANSIT_USER_SEARCHES_PER_MINUTE',
      20,
      1,
      600,
    ),
    AI_TIMEOUT_MS: aiTimeout,
    AI_REGISTER_TIMEOUT_MS: integer(
      env,
      'AI_REGISTER_TIMEOUT_MS',
      Math.max(AI_REGISTER_TIMEOUT_MS, aiTimeout),
      100,
      60000,
    ),
    AI_RETRIES: integer(env, 'AI_RETRIES', AI_RETRIES, 0, 3),
    AI_RETRY_BASE_MS: integer(
      env,
      'AI_RETRY_BASE_MS',
      AI_RETRY_BASE_MS,
      0,
      5000,
    ),
    SWAGGER_ENABLED:
      swaggerSetting === undefined
        ? nodeEnv !== 'production'
        : swaggerSetting === 'true',
  };
}
