type Environment = Record<string, unknown>;
import { authSettings } from '../auth/auth.settings.js';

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

  return {
    ...env,
    NODE_ENV: nodeEnv,
    PORT: port,
    CORS_ORIGINS: corsOrigins,
    SWAGGER_ENABLED:
      swaggerSetting === undefined
        ? nodeEnv !== 'production'
        : swaggerSetting === 'true',
  };
}
