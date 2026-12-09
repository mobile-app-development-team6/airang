import { readWavInfo, toneWav } from '../audio/wav.js';
import { DisabledVoiceProvider } from './disabled-voice-provider.js';
import { MockVoiceProvider } from './mock-voice-provider.js';
import { createVoiceProvider } from './voice-provider.module.js';
import { ProviderError } from './voice-provider.js';
import type { ProviderErrorCode } from './voice-provider.js';

const sample = () => toneWav(1000, 200);
const clone = async (provider: MockVoiceProvider) =>
  (
    await provider.cloneVoice({
      label: 'family-1-mom',
      sample: sample(),
      sampleContentType: 'audio/wav',
    })
  ).providerVoiceId;

async function codeOf(run: () => Promise<unknown>): Promise<ProviderErrorCode> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderError);
    return (error as ProviderError).code;
  }
  throw new Error('expected the provider to reject');
}

describe('ProviderError', () => {
  it.each<[ProviderErrorCode, boolean]>([
    ['UNAVAILABLE', true],
    ['TIMEOUT', true],
    ['RATE_LIMITED', true],
    ['AUTH_FAILED', false],
    ['INVALID_SAMPLE', false],
    ['INVALID_TEXT', false],
    ['VOICE_NOT_FOUND', false],
  ])('%s retryable=%s by default', (code, retryable) => {
    expect(new ProviderError(code).retryable).toBe(retryable);
  });

  it('carries nothing but the code', () => {
    const error = new ProviderError('AUTH_FAILED');
    expect(error.message).toBe('AUTH_FAILED');
    expect(new ProviderError('UNAVAILABLE', false).retryable).toBe(false);
  });
});

describe('createVoiceProvider', () => {
  it('picks the provider by name', () => {
    expect(createVoiceProvider('mock')).toBeInstanceOf(MockVoiceProvider);
    expect(createVoiceProvider('disabled')).toBeInstanceOf(
      DisabledVoiceProvider,
    );
  });
});

describe('DisabledVoiceProvider', () => {
  const provider = new DisabledVoiceProvider();

  it('says it is not a simulation', () => {
    expect(provider).toMatchObject({ name: 'disabled', simulated: false });
  });

  it('refuses every call, and retrying will not help', async () => {
    for (const run of [
      () => provider.cloneVoice(),
      () => provider.deleteVoice(),
      () => provider.synthesize(),
    ]) {
      const error = await run().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({ code: 'UNAVAILABLE', retryable: false });
    }
  });

  it('has no voices to find', async () => {
    expect(await provider.findVoices()).toEqual([]);
  });
});

describe('MockVoiceProvider', () => {
  it('says its audio is simulated', () => {
    expect(new MockVoiceProvider()).toMatchObject({
      name: 'mock',
      simulated: true,
    });
  });

  it('returns an id the backend contract accepts', async () => {
    const provider = new MockVoiceProvider();
    expect(await clone(provider)).toMatch(/^mock_[0-9a-f]{32}$/);
  });

  it('gives each registration its own voice', async () => {
    const provider = new MockVoiceProvider();
    expect(await clone(provider)).not.toBe(await clone(provider));
  });

  it('finds the voices it made by their label, until they are deleted', async () => {
    const provider = new MockVoiceProvider();
    const first = await clone(provider);
    const second = await clone(provider);
    expect(await provider.findVoices('family-1-mom')).toEqual([first, second]);
    expect(await provider.findVoices('family-1-dad')).toEqual([]);

    await provider.deleteVoice(first);
    expect(await provider.findVoices('family-1-mom')).toEqual([second]);
    // Another instance made none of them: a mock keeps nothing anywhere.
    expect(await new MockVoiceProvider().findVoices('family-1-mom')).toEqual(
      [],
    );
  });

  it('records a lookup and can be told to fail it', async () => {
    const provider = new MockVoiceProvider();
    provider.failNext('findVoices', new ProviderError('TIMEOUT'));
    expect(await codeOf(() => provider.findVoices('label'))).toBe('TIMEOUT');
    expect(await provider.findVoices('label')).toEqual([]);
    expect(provider.callCount('findVoices')).toBe(2);
  });

  it('rejects a sample that is not WAV', async () => {
    const provider = new MockVoiceProvider();
    expect(
      await codeOf(() =>
        provider.cloneVoice({
          label: 'x',
          sample: Buffer.from('not audio'),
          sampleContentType: 'audio/wav',
        }),
      ),
    ).toBe('INVALID_SAMPLE');
  });

  it('returns playable WAV with its real length', async () => {
    const provider = new MockVoiceProvider();
    const result = await provider.synthesize({
      text: '옛날 옛날에 곰이 살았어요.',
      providerVoiceId: await clone(provider),
    });
    expect(result.contentType).toBe('audio/wav');
    expect(readWavInfo(result.audio).durationMs).toBe(result.durationMs);
    expect(result.durationMs).toBe(15 * 90);
  });

  it('makes longer text longer and has a minimum length', async () => {
    const provider = new MockVoiceProvider();
    const providerVoiceId = await clone(provider);
    const short = await provider.synthesize({ text: '네.', providerVoiceId });
    const long = await provider.synthesize({
      text: '네. 그럼 우리 같이 가요.',
      providerVoiceId,
    });
    expect(short.durationMs).toBe(300);
    expect(long.durationMs).toBeGreaterThan(short.durationMs);
  });

  it('makes slower speech longer', async () => {
    const provider = new MockVoiceProvider();
    const providerVoiceId = await clone(provider);
    const text = '토끼가 깡충깡충 뛰었어요.';
    const normal = await provider.synthesize({ text, providerVoiceId });
    const slow = await provider.synthesize({
      text,
      providerVoiceId,
      speed: 0.9,
    });
    const fast = await provider.synthesize({
      text,
      providerVoiceId,
      speed: 1.1,
    });
    expect(slow.durationMs).toBeGreaterThan(normal.durationMs);
    expect(fast.durationMs).toBeLessThan(normal.durationMs);
  });

  it('repeats the same audio for the same voice and text', async () => {
    const provider = new MockVoiceProvider();
    const providerVoiceId = await clone(provider);
    const input = { text: '안녕!', providerVoiceId };
    const first = await provider.synthesize(input);
    const second = await provider.synthesize(input);
    expect(first.audio.equals(second.audio)).toBe(true);
  });

  it.each(['', '   ', '\n'])('rejects empty text %j', async (text) => {
    const provider = new MockVoiceProvider();
    const providerVoiceId = await clone(provider);
    expect(
      await codeOf(() => provider.synthesize({ text, providerVoiceId })),
    ).toBe('INVALID_TEXT');
  });

  it.each([0.5, 1.5, Number.NaN])('rejects speed %s', async (speed) => {
    const provider = new MockVoiceProvider();
    const providerVoiceId = await clone(provider);
    expect(
      await codeOf(() =>
        provider.synthesize({ text: '안녕!', providerVoiceId, speed }),
      ),
    ).toBe('INVALID_TEXT');
  });

  it('does not speak in a voice that is not one of its own', async () => {
    const provider = new MockVoiceProvider();
    expect(
      await codeOf(() =>
        provider.synthesize({ text: '안녕!', providerVoiceId: 'mock_unknown' }),
      ),
    ).toBe('VOICE_NOT_FOUND');
  });

  it('stops speaking in a deleted voice', async () => {
    const provider = new MockVoiceProvider();
    const providerVoiceId = await clone(provider);
    await provider.deleteVoice(providerVoiceId);
    expect(
      await codeOf(() =>
        provider.synthesize({ text: '안녕!', providerVoiceId }),
      ),
    ).toBe('VOICE_NOT_FOUND');
  });

  it('treats deleting a missing voice as done', async () => {
    const provider = new MockVoiceProvider();
    await expect(provider.deleteVoice('mock_unknown')).resolves.toBeUndefined();
    const providerVoiceId = await clone(provider);
    await provider.deleteVoice(providerVoiceId);
    await expect(
      provider.deleteVoice(providerVoiceId),
    ).resolves.toBeUndefined();
  });

  it('still speaks in a voice made before a restart', async () => {
    const providerVoiceId = await clone(new MockVoiceProvider());
    await expect(
      new MockVoiceProvider().synthesize({ text: '안녕!', providerVoiceId }),
    ).resolves.toMatchObject({ contentType: 'audio/wav' });
  });

  it('passes the label it was given', async () => {
    const provider = new MockVoiceProvider();
    await clone(provider);
    expect(provider.calls[0]).toEqual({
      operation: 'cloneVoice',
      label: 'family-1-mom',
    });
  });

  describe('for tests of callers', () => {
    it('records every call with what was asked', async () => {
      const provider = new MockVoiceProvider();
      const providerVoiceId = await clone(provider);
      await provider.synthesize({ text: '안녕!', providerVoiceId });
      await provider.synthesize({
        text: '잘 가!',
        providerVoiceId,
        speed: 0.9,
      });
      await provider.deleteVoice(providerVoiceId);

      expect(provider.callCount('cloneVoice')).toBe(1);
      expect(provider.callCount('synthesize')).toBe(2);
      expect(provider.callCount('deleteVoice')).toBe(1);
      expect(provider.calls[1]).toEqual({
        operation: 'synthesize',
        providerVoiceId,
        text: '안녕!',
        speed: 1,
      });
      expect(provider.calls[2]).toMatchObject({ text: '잘 가!', speed: 0.9 });
    });

    it('fails the next calls on request, then recovers', async () => {
      const provider = new MockVoiceProvider();
      const providerVoiceId = await clone(provider);
      const input = { text: '안녕!', providerVoiceId };
      provider.failNext('synthesize', new ProviderError('UNAVAILABLE'), 2);

      expect(await codeOf(() => provider.synthesize(input))).toBe(
        'UNAVAILABLE',
      );
      expect(await codeOf(() => provider.synthesize(input))).toBe(
        'UNAVAILABLE',
      );
      await expect(provider.synthesize(input)).resolves.toMatchObject({
        contentType: 'audio/wav',
      });
      expect(provider.callCount('synthesize')).toBe(3);
    });

    it('fails only the operation it was told to', async () => {
      const provider = new MockVoiceProvider();
      provider.failNext('deleteVoice', new ProviderError('TIMEOUT'));
      const providerVoiceId = await clone(provider);
      expect(await codeOf(() => provider.deleteVoice(providerVoiceId))).toBe(
        'TIMEOUT',
      );
      // The failed delete left the voice in place.
      await expect(
        provider.synthesize({ text: '안녕!', providerVoiceId }),
      ).resolves.toBeDefined();
    });
  });
});

describe('MockVoiceProvider with a synthesis delay', () => {
  it('takes the configured time for each sentence', async () => {
    const provider = new MockVoiceProvider(60);
    const providerVoiceId = await clone(provider);
    const startedAt = Date.now();
    await provider.synthesize({ text: '옛날 옛날에.', providerVoiceId });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(50);
  });

  it('does not make a refused request wait', async () => {
    const provider = new MockVoiceProvider(5000);
    const startedAt = Date.now();
    expect(
      await codeOf(() =>
        provider.synthesize({
          text: '옛날 옛날에.',
          providerVoiceId: 'nobody',
        }),
      ),
    ).toBe('VOICE_NOT_FOUND');
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it('fails the sentences that hold the configured text, and only those', async () => {
    const provider = createVoiceProvider(
      'mock',
      0,
      undefined,
      '작은 곰이',
    ) as MockVoiceProvider;
    const providerVoiceId = await clone(provider);
    expect(
      await codeOf(() =>
        provider.synthesize({
          text: '작은 곰이 노란 우산을 들고 길을 나섰어요.',
          providerVoiceId,
        }),
      ),
    ).toBe('INVALID_TEXT');
    // The same text fails again: retrying must not get around it.
    expect(
      await codeOf(() =>
        provider.synthesize({
          text: '작은 곰이 노란 우산을 들고 길을 나섰어요.',
          providerVoiceId,
        }),
      ),
    ).toBe('INVALID_TEXT');
    const made = await provider.synthesize({
      text: '나도 함께 걸어도 될까?',
      providerVoiceId,
    });
    expect(made.durationMs).toBeGreaterThan(0);
  });

  it('passes the delay from the configuration to the mock', async () => {
    const provider = createVoiceProvider('mock', 60) as MockVoiceProvider;
    const providerVoiceId = await clone(provider);
    const startedAt = Date.now();
    await provider.synthesize({ text: '옛날 옛날에.', providerVoiceId });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(50);
  });
});
