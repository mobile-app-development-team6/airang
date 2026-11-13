import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/service-key.guard.js';

export const SERVICE_NAME = 'airang-ai';
export const CONTRACT_VERSION = 'v1';

@Controller()
export class HealthController {
  /** Process liveness only. Says nothing about the voice provider. */
  @Public()
  @Get('health')
  check() {
    return { status: 'ok', service: SERVICE_NAME };
  }

  /** Lets the backend confirm that its key is accepted. */
  @Get('status')
  status() {
    return { service: SERVICE_NAME, contractVersion: CONTRACT_VERSION };
  }
}
