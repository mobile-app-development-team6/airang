import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import {
  assertId,
  parseCancelRegistration,
  parseRegisterVoice,
} from './voice-request.js';
import { VoicesService } from './voices.service.js';

/** The voice routes of the AI service HTTP v1 contract (backend/docs/ai-contract.md). */
@Controller()
export class VoicesController {
  constructor(@Inject(VoicesService) private readonly voices: VoicesService) {}

  @Post('voices')
  @HttpCode(200)
  register(
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.voices.register(parseRegisterVoice(body, idempotencyKey));
  }

  @Get('voices/:voiceId')
  get(@Param('voiceId') voiceId: string) {
    assertId(voiceId, 'voiceId');
    return this.voices.get(voiceId);
  }

  @Delete('voices/:voiceId')
  async remove(@Param('voiceId') voiceId: string) {
    assertId(voiceId, 'voiceId');
    await this.voices.delete(voiceId);
    return { voiceId, status: 'deleted' };
  }

  @Delete('voice-registrations/:requestKey')
  async cancel(@Param('requestKey') key: string, @Body() body: unknown) {
    const { familyId, requestKey } = parseCancelRegistration(key, body);
    await this.voices.cancel(familyId, requestKey);
    return { requestId: requestKey, status: 'cancelled' };
  }
}
