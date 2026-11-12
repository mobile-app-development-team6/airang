import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AI_ADAPTER } from './ai.contract.js';
import { HttpAiAdapter } from './http-ai.adapter.js';
import { MockAiAdapter } from './mock-ai.adapter.js';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: AI_ADAPTER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const mode = config.get<string>('AI_ADAPTER');
        if (mode === 'mock' && config.get('NODE_ENV') !== 'production')
          return new MockAiAdapter();
        if (mode !== 'http')
          throw new Error(
            'AI_ADAPTER must explicitly select http or non-production mock',
          );
        return new HttpAiAdapter({
          baseUrl: config.getOrThrow('AI_BASE_URL'),
          apiKey: config.getOrThrow('AI_API_KEY'),
          audioHosts: config
            .getOrThrow<string>('AI_AUDIO_HOSTS')
            .split(',')
            .map((host) => host.trim())
            .filter(Boolean),
        });
      },
    },
  ],
  exports: [AI_ADAPTER],
})
export class AiModule {}
