import { setTimeout as delay } from 'node:timers/promises';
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

export interface HttpAiOptions {
  baseUrl: string;
  apiKey: string;
  audioHosts: string[];
  timeoutMs?: number;
  retries?: number;
  allowLocalHttp?: boolean;
}

export class HttpAiAdapter implements AiAdapter {
  private readonly baseUrl: URL;
  private readonly timeout: number;
  private readonly retries: number;
  constructor(private readonly options: HttpAiOptions) {
    this.baseUrl = new URL(options.baseUrl);
    const local =
      options.allowLocalHttp &&
      this.baseUrl.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(this.baseUrl.hostname);
    if (
      (!local && this.baseUrl.protocol !== 'https:') ||
      this.baseUrl.username ||
      this.baseUrl.password ||
      this.baseUrl.search ||
      this.baseUrl.hash
    )
      throw new AiError('INVALID_REQUEST');
    if (
      !options.apiKey ||
      /[\r\n]/.test(options.apiKey) ||
      options.audioHosts.length === 0
    )
      throw new AiError('INVALID_REQUEST');
    this.timeout = options.timeoutMs ?? 5000;
    this.retries = options.retries ?? 2;
    if (
      !Number.isInteger(this.timeout) ||
      this.timeout < 1 ||
      this.timeout > 60000 ||
      !Number.isInteger(this.retries) ||
      this.retries < 0 ||
      this.retries > 3
    )
      throw new AiError('INVALID_REQUEST');
    if (!this.baseUrl.pathname.endsWith('/')) this.baseUrl.pathname += '/';
  }
  private async request(
    path: string,
    method: string,
    body?: unknown,
    key?: string,
  ): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      const signal = AbortSignal.timeout(this.timeout);
      try {
        const response = await fetch(new URL(path, this.baseUrl), {
          method,
          redirect: 'error',
          signal,
          headers: {
            authorization: `Bearer ${this.options.apiKey}`,
            'content-type': 'application/json',
            ...(key ? { 'idempotency-key': key } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        if (!response.ok) {
          let upstreamCode: unknown;
          if ([400, 402, 429].includes(response.status)) {
            try {
              if (
                response.body &&
                response.headers
                  .get('content-type')
                  ?.includes('application/json')
              ) {
                const reader = response.body.getReader();
                const chunks: Uint8Array[] = [];
                let length = 0;
                try {
                  for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    length += value.length;
                    if (length > 4096) break;
                    chunks.push(value);
                  }
                  if (length <= 4096)
                    upstreamCode = (
                      JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
                        code?: unknown;
                      }
                    )?.code;
                } finally {
                  await reader.cancel();
                }
              } else await response.body?.cancel();
            } catch {
              // The status still determines the generic error below.
            }
          } else await response.body?.cancel();
          if (upstreamCode === 'SAMPLE_TOO_SHORT')
            throw new AiError('SAMPLE_TOO_SHORT');
          // The recording holds no speech; sending the same sample again cannot work.
          if (upstreamCode === 'SAMPLE_NOT_SPEECH')
            throw new AiError('SAMPLE_NOT_SPEECH');
          if (upstreamCode === 'QUOTA_EXCEEDED')
            throw new AiError('QUOTA_EXCEEDED');
          if (response.status === 401 || response.status === 403)
            throw new AiError('AUTH_FAILED');
          if (response.status === 404) throw new AiError('NOT_FOUND');
          if (response.status === 409) throw new AiError('CONFLICT');
          if (response.status === 429 || response.status >= 500)
            throw new AiError('UNAVAILABLE', true);
          throw new AiError('INVALID_REQUEST');
        }
        if (
          !response.headers.get('content-type')?.includes('application/json') ||
          !response.body
        ) {
          await response.body?.cancel();
          throw new AiError('INVALID_RESPONSE');
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > 1024 * 1024) throw new AiError('INVALID_RESPONSE');
            chunks.push(value);
          }
          return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        } catch (error) {
          await reader.cancel();
          throw error;
        }
      } catch (error) {
        const mapped =
          error instanceof AiError
            ? error
            : error instanceof SyntaxError
              ? new AiError('INVALID_RESPONSE')
              : signal.aborted
                ? new AiError('TIMEOUT', true)
                : new AiError('UNAVAILABLE', true);
        if (!mapped.retryable || attempt >= this.retries) throw mapped;
        await delay(25 * 2 ** attempt);
      }
    }
  }
  private voice(value: unknown): VoiceResult {
    const result = value as Partial<VoiceResult> | null;
    if (
      !result ||
      typeof result.voiceId !== 'string' ||
      !/^[\w-]{1,128}$/.test(result.voiceId) ||
      !['pending', 'ready', 'failed', 'deleted'].includes(result.status ?? '')
    )
      throw new AiError('INVALID_RESPONSE');
    if (
      result.errorCode !== undefined &&
      (result.status !== 'failed' ||
        typeof result.errorCode !== 'string' ||
        !/^[A-Z0-9_]{1,80}$/.test(result.errorCode))
    )
      throw new AiError('INVALID_RESPONSE');
    return {
      voiceId: result.voiceId,
      status: result.status!,
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
    };
  }
  private job(value: unknown): JobResult {
    const result = value as JobResult | null;
    if (
      !result ||
      typeof result.jobId !== 'string' ||
      !/^[\w-]{1,128}$/.test(result.jobId) ||
      !['queued', 'running', 'partial', 'completed', 'failed'].includes(
        result.status,
      ) ||
      !Array.isArray(result.sentences) ||
      !result.sentences.length ||
      result.sentences.length > 500
    )
      throw new AiError('INVALID_RESPONSE');
    const ids = new Set<string>();
    const sentences = result.sentences.map((sentence) => {
      if (
        !sentence ||
        typeof sentence.sentenceId !== 'string' ||
        !/^[\w-]{1,128}$/.test(sentence.sentenceId) ||
        ids.has(sentence.sentenceId) ||
        !['pending', 'completed', 'failed'].includes(sentence.status)
      )
        throw new AiError('INVALID_RESPONSE');
      ids.add(sentence.sentenceId);
      if (sentence.status === 'completed') {
        let url: URL;
        try {
          url = new URL(sentence.audioUrl!);
        } catch {
          throw new AiError('INVALID_RESPONSE');
        }
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          !this.options.audioHosts.includes(url.hostname) ||
          (url.port && url.port !== '443')
        )
          throw new AiError('INVALID_RESPONSE');
        return {
          sentenceId: sentence.sentenceId,
          status: sentence.status,
          audioUrl: url.toString(),
          ...(sentence.expiresAt !== undefined
            ? { expiresAt: this.expiry(sentence.expiresAt) }
            : {}),
        };
      }
      if (
        sentence.audioUrl !== undefined ||
        (sentence.status === 'failed' &&
          (typeof sentence.errorCode !== 'string' ||
            !/^[A-Z0-9_]{1,80}$/.test(sentence.errorCode)))
      )
        throw new AiError('INVALID_RESPONSE');
      return {
        sentenceId: sentence.sentenceId,
        status: sentence.status,
        ...(sentence.status === 'failed'
          ? { errorCode: sentence.errorCode }
          : {}),
      };
    });
    if (
      (result.status === 'completed' &&
        sentences.some((s) => s.status !== 'completed')) ||
      (result.status === 'queued' &&
        sentences.some((s) => s.status !== 'pending')) ||
      (result.status === 'failed' &&
        sentences.some((s) => s.status !== 'failed'))
    )
      throw new AiError('INVALID_RESPONSE');
    return { jobId: result.jobId, status: result.status, sentences };
  }
  private expiry(value: string): string {
    if (
      typeof value !== 'string' ||
      !Number.isFinite(Date.parse(value)) ||
      !/^\d{4}-\d{2}-\d{2}T/.test(value)
    )
      throw new AiError('INVALID_RESPONSE');
    return new Date(value).toISOString();
  }
  async registerVoice(input: VoiceRequest): Promise<VoiceResult> {
    validateVoiceRequest(input);
    return this.voice(
      await this.request('voices', 'POST', input, input.idempotencyKey),
    );
  }
  async cancelVoiceRegistration(input: VoiceRequest): Promise<void> {
    validateVoiceRequest(input);
    const response = (await this.request(
      `voice-registrations/${input.idempotencyKey}`,
      'DELETE',
      { familyId: input.familyId },
    )) as { requestId?: unknown; status?: unknown } | null;
    if (
      response?.requestId !== input.idempotencyKey ||
      response.status !== 'cancelled'
    )
      throw new AiError('INVALID_RESPONSE');
  }
  async getVoice(id: string): Promise<VoiceResult> {
    validateId(id);
    const result = this.voice(await this.request(`voices/${id}`, 'GET'));
    if (result.voiceId !== id) throw new AiError('INVALID_RESPONSE');
    return result;
  }
  async deleteVoice(id: string): Promise<VoiceResult> {
    validateId(id);
    const result = this.voice(await this.request(`voices/${id}`, 'DELETE'));
    if (result.voiceId !== id || result.status !== 'deleted')
      throw new AiError('INVALID_RESPONSE');
    return result;
  }
  async synthesize(input: SynthesisRequest): Promise<JobResult> {
    validateSynthesis(input);
    const result = this.job(
      await this.request('story-jobs', 'POST', input, input.idempotencyKey),
    );
    if (
      result.sentences.length !== input.sentences.length ||
      result.sentences.some(
        (sentence) =>
          !input.sentences.some(
            (expected) => expected.sentenceId === sentence.sentenceId,
          ),
      )
    )
      throw new AiError('INVALID_RESPONSE');
    return result;
  }
  async getJob(id: string): Promise<JobResult> {
    validateId(id);
    const result = this.job(await this.request(`story-jobs/${id}`, 'GET'));
    if (result.jobId !== id) throw new AiError('INVALID_RESPONSE');
    return result;
  }
}
