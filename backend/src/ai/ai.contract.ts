export const AI_ADAPTER = Symbol('AI_ADAPTER');
export type VoiceState = 'pending' | 'ready' | 'failed' | 'deleted';
export type JobState =
  'queued' | 'running' | 'partial' | 'completed' | 'failed';
export interface VoiceRequest {
  familyId: string;
  sampleMediaId: string;
  idempotencyKey: string;
}
export interface VoiceResult {
  voiceId: string;
  status: VoiceState;
}
export interface SentenceInput {
  sentenceId: string;
  text: string;
  voiceId: string;
}
export interface SynthesisRequest {
  familyId: string;
  storyId: string;
  idempotencyKey: string;
  sentences: SentenceInput[];
}
export interface SentenceResult {
  sentenceId: string;
  status: 'pending' | 'completed' | 'failed';
  audioUrl?: string;
  errorCode?: string;
}
export interface JobResult {
  jobId: string;
  status: JobState;
  sentences: SentenceResult[];
}
export interface AiAdapter {
  registerVoice(input: VoiceRequest): Promise<VoiceResult>;
  getVoice(voiceId: string): Promise<VoiceResult>;
  deleteVoice(voiceId: string): Promise<VoiceResult>;
  synthesize(input: SynthesisRequest): Promise<JobResult>;
  getJob(jobId: string): Promise<JobResult>;
}
export class AiError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_REQUEST'
      | 'AUTH_FAILED'
      | 'UNAVAILABLE'
      | 'TIMEOUT'
      | 'INVALID_RESPONSE'
      | 'NOT_FOUND'
      | 'CONFLICT',
    public readonly retryable = false,
  ) {
    super(code);
    this.name = 'AiError';
  }
}

export function validateId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw new AiError('INVALID_REQUEST');
}
export function validateVoiceRequest(input: VoiceRequest): void {
  validateId(input?.familyId);
  validateId(input?.sampleMediaId);
  validateId(input?.idempotencyKey);
}
export function validateSynthesis(input: SynthesisRequest): void {
  validateId(input?.familyId);
  validateId(input?.storyId);
  validateId(input?.idempotencyKey);
  if (
    !Array.isArray(input.sentences) ||
    !input.sentences.length ||
    input.sentences.length > 500
  )
    throw new AiError('INVALID_REQUEST');
  const ids = new Set<string>();
  for (const sentence of input.sentences) {
    validateId(sentence?.sentenceId);
    validateId(sentence?.voiceId);
    if (
      ids.has(sentence.sentenceId) ||
      typeof sentence.text !== 'string' ||
      !sentence.text.trim() ||
      sentence.text.length > 2000
    )
      throw new AiError('INVALID_REQUEST');
    ids.add(sentence.sentenceId);
  }
  if (
    input.sentences.reduce((sum, sentence) => sum + sentence.text.length, 0) >
    100000
  )
    throw new AiError('INVALID_REQUEST');
}
