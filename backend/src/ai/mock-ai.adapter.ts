import { createHash } from 'node:crypto';
import {
  AiError,
  validateId,
  validateSynthesis,
  validateVoiceRequest,
} from './ai.contract.js';
import type {
  AiAdapter,
  JobResult,
  SynthesisRequest,
  VoiceRequest,
  VoiceResult,
} from './ai.contract.js';

export type MockScenario =
  | 'success'
  | 'voice-pending'
  | 'voice-failed'
  | 'queued'
  | 'partial'
  | 'failed'
  | 'timeout'
  | 'delete-failed';

/** Explicit development simulator; never selected as a fallback for HTTP failures. */
export class MockAiAdapter implements AiAdapter {
  private voices = new Map<string, VoiceResult>();
  private jobs = new Map<string, JobResult>();
  private requests = new Map<string, { fingerprint: string; id: string }>();
  private cancelledVoices = new Set<string>();
  constructor(private readonly scenario: MockScenario = 'success') {}

  private key(kind: string, input: VoiceRequest | SynthesisRequest): string {
    const key = `${kind}:${input.familyId}:${input.idempotencyKey}`;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(input))
      .digest('hex');
    const existing = this.requests.get(key);
    if (existing && existing.fingerprint !== fingerprint)
      throw new AiError('CONFLICT');
    const id =
      existing?.id ??
      `${kind}_${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
    this.requests.set(key, { fingerprint, id });
    return id;
  }
  async registerVoice(input: VoiceRequest): Promise<VoiceResult> {
    validateVoiceRequest(input);
    if (this.cancelledVoices.has(`${input.familyId}:${input.idempotencyKey}`))
      throw new AiError('CONFLICT');
    if (this.scenario === 'timeout') throw new AiError('TIMEOUT', true);
    const id = this.key('voice', input);
    if (!this.voices.has(id))
      this.voices.set(id, {
        voiceId: id,
        status:
          this.scenario === 'voice-failed'
            ? 'failed'
            : this.scenario === 'voice-pending'
              ? 'pending'
              : 'ready',
      });
    return this.getVoice(id);
  }
  async getVoice(voiceId: string): Promise<VoiceResult> {
    validateId(voiceId);
    const result = this.voices.get(voiceId);
    if (!result) throw new AiError('NOT_FOUND');
    return structuredClone(result);
  }
  async deleteVoice(voiceId: string): Promise<VoiceResult> {
    await this.getVoice(voiceId);
    if (this.scenario === 'delete-failed')
      throw new AiError('UNAVAILABLE', true);
    this.voices.set(voiceId, { voiceId, status: 'deleted' });
    return this.getVoice(voiceId);
  }
  async synthesize(input: SynthesisRequest): Promise<JobResult> {
    validateSynthesis(input);
    if (this.scenario === 'timeout') throw new AiError('TIMEOUT', true);
    for (const sentence of input.sentences) {
      if ((await this.getVoice(sentence.voiceId)).status !== 'ready')
        throw new AiError('CONFLICT');
    }
    const id = this.key('job', input);
    if (!this.jobs.has(id))
      this.jobs.set(id, {
        jobId: id,
        status:
          this.scenario === 'queued'
            ? 'queued'
            : this.scenario === 'failed'
              ? 'failed'
              : this.scenario === 'partial'
                ? 'partial'
                : 'completed',
        sentences: input.sentences.map((sentence, index) => {
          if (this.scenario === 'queued')
            return { sentenceId: sentence.sentenceId, status: 'pending' };
          if (
            this.scenario === 'failed' ||
            (this.scenario === 'partial' && index % 2 === 1)
          )
            return {
              sentenceId: sentence.sentenceId,
              status: 'failed',
              errorCode: 'MOCK_SYNTHESIS_FAILED',
            };
          return {
            sentenceId: sentence.sentenceId,
            status: 'completed',
            audioUrl: `https://mock.invalid/audio/${id}/${sentence.sentenceId}.wav`,
          };
        }),
      });
    return this.getJob(id);
  }
  async cancelVoiceRegistration(input: VoiceRequest): Promise<void> {
    validateVoiceRequest(input);
    if (this.scenario === 'delete-failed')
      throw new AiError('UNAVAILABLE', true);
    this.cancelledVoices.add(`${input.familyId}:${input.idempotencyKey}`);
    const request = this.requests.get(
      `voice:${input.familyId}:${input.idempotencyKey}`,
    );
    if (request)
      this.voices.set(request.id, { voiceId: request.id, status: 'deleted' });
  }
  async getJob(jobId: string): Promise<JobResult> {
    validateId(jobId);
    const result = this.jobs.get(jobId);
    if (!result) throw new AiError('NOT_FOUND');
    return structuredClone(result);
  }
}
