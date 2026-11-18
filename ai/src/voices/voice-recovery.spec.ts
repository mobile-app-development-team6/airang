import { toneWav } from '../audio/wav.js';
import { IN_MEMORY, openDatabase } from '../database/database.js';
import { DisabledVoiceProvider } from '../provider/disabled-voice-provider.js';
import { MockVoiceProvider } from '../provider/mock-voice-provider.js';
import { ProviderError } from '../provider/voice-provider.js';
import type { VoiceProvider } from '../provider/voice-provider.js';
import {
  isRestored,
  voiceIdFor,
  voiceLabel,
  VoiceRecovery,
} from './voice-recovery.js';
import { VoiceRepository } from './voice.repository.js';

const VOICE = voiceIdFor('family-1', 'key-1');

/** A provider that already holds a voice under the label, as after a wiped disk. */
async function providerWith(...voiceIds: string[]) {
  const provider = new MockVoiceProvider();
  const made: string[] = [];
  for (const voiceId of voiceIds) {
    const { providerVoiceId } = await provider.cloneVoice({
      label: voiceLabel(voiceId),
      sample: toneWav(1000, 200),
      sampleContentType: 'audio/wav',
    });
    made.push(providerVoiceId);
  }
  provider.calls.length = 0;
  return { provider, made };
}

function setup(provider: VoiceProvider) {
  const db = openDatabase(IN_MEMORY);
  return {
    recovery: new VoiceRecovery(db, provider),
    voices: new VoiceRepository(db),
  };
}

describe('voiceIdFor', () => {
  it('gives the same id for the same request, in the shape of every voice id', () => {
    expect(voiceIdFor('family-1', 'key-1')).toBe(VOICE);
    expect(VOICE).toMatch(/^v_[0-9a-f]{32}$/);
  });

  it('gives another id for another family or another key', () => {
    expect(voiceIdFor('family-2', 'key-1')).not.toBe(VOICE);
    expect(voiceIdFor('family-1', 'key-2')).not.toBe(VOICE);
  });

  it('does not confuse where the family ends and the key begins', () => {
    expect(voiceIdFor('a-b', 'c')).not.toBe(voiceIdFor('a', 'b-c'));
    expect(voiceIdFor('a', '')).not.toBe(voiceIdFor('', 'a'));
  });

  it('says nothing about the family or the key', () => {
    expect(VOICE).not.toContain('family');
    expect(VOICE).not.toContain('key');
    expect(voiceLabel(VOICE)).toBe(`airang-${VOICE}`);
  });
});

describe('VoiceRecovery.find', () => {
  it('writes back the record of a voice only the provider knows', async () => {
    const { provider, made } = await providerWith(VOICE);
    const { recovery, voices } = setup(provider);

    const record = await recovery.find(VOICE);
    expect(record).toMatchObject({
      voiceId: VOICE,
      status: 'ready',
      provider: 'mock',
      providerVoiceId: made[0],
      errorCode: null,
    });
    expect(voices.get(VOICE)).toEqual(record);
    expect(isRestored(record!)).toBe(true);
    expect(provider.calls).toEqual([
      { operation: 'findVoices', label: `airang-${VOICE}` },
    ]);
  });

  it('answers from the record without asking the provider', async () => {
    const { provider } = await providerWith(VOICE);
    const { recovery } = setup(provider);
    const first = await recovery.find(VOICE);
    provider.calls.length = 0;

    expect(await recovery.find(VOICE)).toEqual(first);
    expect(provider.calls).toEqual([]);
  });

  it('says null and writes nothing when the provider has no such voice', async () => {
    const { provider } = await providerWith(voiceIdFor('family-2', 'key-1'));
    const { recovery, voices } = setup(provider);

    expect(await recovery.find(VOICE)).toBeNull();
    expect(voices.get(VOICE)).toBeNull();
    expect(provider.callCount('findVoices')).toBe(1);
  });

  it('never asks the provider about an id this service could not have issued', async () => {
    const { provider } = await providerWith(VOICE);
    const { recovery } = setup(provider);

    for (const id of [
      'v_missing',
      'voice-1',
      `${VOICE}0`,
      VOICE.toUpperCase(),
    ]) {
      expect(await recovery.find(id)).toBeNull();
    }
    expect(provider.calls).toEqual([]);
  });

  it('rejects, and writes nothing, when the provider cannot be asked', async () => {
    const { provider } = await providerWith(VOICE);
    const { recovery, voices } = setup(provider);
    provider.failNext('findVoices', new ProviderError('UNAVAILABLE'));

    await expect(recovery.find(VOICE)).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(voices.get(VOICE)).toBeNull();
    // The next request asks again and succeeds.
    expect(await recovery.find(VOICE)).toMatchObject({ status: 'ready' });
  });

  it('asks the provider once for requests that arrive together', async () => {
    const { provider } = await providerWith(VOICE);
    const { recovery } = setup(provider);

    const records = await Promise.all([
      recovery.find(VOICE),
      recovery.find(VOICE),
      recovery.find(VOICE),
    ]);
    expect(provider.callCount('findVoices')).toBe(1);
    expect(records[1]).toEqual(records[0]);
    expect(records[2]).toEqual(records[0]);
  });

  it('keeps a record that was written while the provider was asked', async () => {
    const { provider } = await providerWith(VOICE);
    const { recovery, voices } = setup(provider);

    const finding = recovery.find(VOICE);
    voices.insert({
      voiceId: VOICE,
      familyId: 'family-1',
      requestKey: 'key-1',
      fingerprint: 'f',
      status: 'pending',
      provider: 'mock',
      providerVoiceId: null,
    });
    expect(await finding).toMatchObject({
      status: 'pending',
      familyId: 'family-1',
    });
    expect(isRestored(voices.get(VOICE)!)).toBe(false);
  });

  it('takes the first voice when several carry the label', async () => {
    const { provider, made } = await providerWith(VOICE, VOICE);
    const { recovery } = setup(provider);
    expect((await recovery.find(VOICE))?.providerVoiceId).toBe(made[0]);
  });

  it('skips a voice the provider has deleted', async () => {
    const { provider, made } = await providerWith(VOICE, VOICE);
    await provider.deleteVoice(made[0]);
    const { recovery } = setup(provider);
    expect((await recovery.find(VOICE))?.providerVoiceId).toBe(made[1]);
  });

  it('finds nothing when no provider is configured', async () => {
    const { recovery, voices } = setup(new DisabledVoiceProvider());
    expect(await recovery.find(VOICE)).toBeNull();
    expect(voices.get(VOICE)).toBeNull();
  });
});
