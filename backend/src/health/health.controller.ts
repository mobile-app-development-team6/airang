import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** How long the database may take to answer before the service counts as not ready. */
export const READY_TIMEOUT_MS = 2000;

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
  /**
   * Liveness for the host's probe: the process answers. It must not depend on
   * the database, or a slow database would get a healthy process restarted.
   */
  @Get()
  @ApiOkResponse({
    schema: {
      example: { status: 'ok', service: 'airang-backend' },
    },
  })
  check() {
    return { status: 'ok', service: 'airang-backend' };
  }
  /** Readiness for people and scripts: the database answers too. */
  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async ready() {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.db.query('SELECT 1'),
        new Promise((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('database timeout')),
            READY_TIMEOUT_MS,
          );
        }),
      ]);
    } catch {
      throw new ServiceUnavailableException({
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database is not answering',
      });
    } finally {
      clearTimeout(timer);
    }
    return { status: 'ok', service: 'airang-backend', database: 'ok' };
  }
}
