import { AiError } from './ai.contract.js';
import type {
  AiAdapter,
  JobResult,
  SynthesisRequest,
  VoiceRequest,
  VoiceResult,
} from './ai.contract.js';
/** Keeps non-AI APIs available while failing AI requests explicitly. */
export class DisabledAiAdapter implements AiAdapter {
  private unavailable<T>(): Promise<T> {
    return Promise.reject(new AiError('UNAVAILABLE'));
  }
  registerVoice(_input: VoiceRequest): Promise<VoiceResult> {
    return this.unavailable();
  }
  getVoice(_id: string): Promise<VoiceResult> {
    return this.unavailable();
  }
  deleteVoice(_id: string): Promise<VoiceResult> {
    return this.unavailable();
  }
  cancelVoiceRegistration(_input: VoiceRequest): Promise<void> {
    return this.unavailable();
  }
  synthesize(_input: SynthesisRequest): Promise<JobResult> {
    return this.unavailable();
  }
  getJob(_id: string): Promise<JobResult> {
    return this.unavailable();
  }
}
