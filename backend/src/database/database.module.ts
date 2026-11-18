import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { databaseOptions } from './database.options.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        ...databaseOptions({
          DATABASE_URL: config.get('DATABASE_URL'),
          DATABASE_SSL: config.get('DATABASE_SSL'),
          DATABASE_CA_FILE: config.get('DATABASE_CA_FILE'),
          NODE_ENV: config.get('NODE_ENV'),
        }),
        retryAttempts: 1,
      }),
    }),
  ],
})
export class DatabaseModule {}
