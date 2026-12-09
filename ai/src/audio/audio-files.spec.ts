import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IN_MEMORY, openDatabase } from '../database/database.js';
import { AudioCache } from './audio-cache.js';
import { LocalAudioStorage } from './audio-storage.js';
import { AudioUrlSigner } from './audio-url.js';
import { toneWav } from './wav.js';

const name = (letter: string, extension = 'wav') =>
  `${letter.repeat(64)}.${extension}`;

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'airang-ai-audio-'));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe('LocalAudioStorage', () => {
  it('creates its folder, including missing parents', () => {
    const storage = new LocalAudioStorage(join(directory, 'a', 'b'));
    storage.save(name('a'), Buffer.from('audio'));
    expect(readdirSync(join(directory, 'a', 'b'))).toEqual([name('a')]);
  });

  it('saves, reads, and deletes a clip', () => {
    const storage = new LocalAudioStorage(directory);
    const audio = toneWav(300, 200);
    expect(storage.exists(name('a'))).toBe(false);
    expect(storage.read(name('a'))).toBeNull();

    storage.save(name('a'), audio);
    expect(storage.exists(name('a'))).toBe(true);
    expect(storage.read(name('a'))?.equals(audio)).toBe(true);

    storage.delete(name('a'));
    expect(storage.exists(name('a'))).toBe(false);
    storage.delete(name('a')); // already gone
  });

  it('replaces a clip and leaves no temporary file behind', () => {
    const storage = new LocalAudioStorage(directory);
    storage.save(name('a'), Buffer.from('first'));
    storage.save(name('a'), Buffer.from('second'));
    expect(storage.read(name('a'))?.toString()).toBe('second');
    expect(readdirSync(directory)).toEqual([name('a')]);
  });

  it.each([
    '../secret.wav',
    'a.wav',
    `${'a'.repeat(64)}.txt`,
    `${'A'.repeat(64)}.wav`,
    `${'a'.repeat(64)}.wav/../x`,
    '',
  ])('refuses the name %j', (fileName) => {
    const storage = new LocalAudioStorage(directory);
    expect(() => storage.save(fileName, Buffer.from('x'))).toThrow(
      'invalid audio file name',
    );
    expect(() => storage.delete(fileName)).toThrow('invalid audio file name');
    expect(storage.exists(fileName)).toBe(false);
    expect(storage.read(fileName)).toBeNull();
  });
});

describe('AudioCache', () => {
  const setup = () => {
    const storage = new LocalAudioStorage(directory);
    const db = openDatabase(IN_MEMORY);
    return { storage, db, cache: new AudioCache(db, storage) };
  };
  const entry = (letter: string, voiceId = 'v_1') => ({
    cacheKey: letter.repeat(64),
    voiceId,
    fileName: name(letter),
    contentType: 'audio/wav',
    durationMs: 300,
  });

  it('stores a clip with its length and size', () => {
    const { cache, storage } = setup();
    const audio = toneWav(300, 200);
    expect(cache.put(entry('a'), audio)).toEqual({
      ...entry('a'),
      bytes: audio.length,
    });
    expect(cache.get('a'.repeat(64))).toEqual({
      ...entry('a'),
      bytes: audio.length,
    });
    expect(storage.read(name('a'))?.equals(audio)).toBe(true);
  });

  it('misses an unknown key', () => {
    expect(setup().cache.get('z'.repeat(64))).toBeNull();
  });

  it('treats a row whose file is gone as a miss and forgets it', () => {
    const { cache, storage, db } = setup();
    cache.put(entry('a'), toneWav(300, 200));
    storage.delete(name('a'));
    expect(cache.get('a'.repeat(64))).toBeNull();
    expect(db.prepare('SELECT count(*) AS n FROM audio_cache').get()).toEqual({
      n: 0,
    });
  });

  it('overwrites the same key', () => {
    const { cache } = setup();
    cache.put(entry('a'), toneWav(300, 200));
    cache.put({ ...entry('a'), durationMs: 500 }, toneWav(500, 200));
    expect(cache.get('a'.repeat(64))?.durationMs).toBe(500);
  });

  it('purges every clip of one voice and nothing else', () => {
    const { cache, storage } = setup();
    cache.put(entry('a', 'v_1'), toneWav(300, 200));
    cache.put(entry('b', 'v_1'), toneWav(300, 200));
    cache.put(entry('c', 'v_2'), toneWav(300, 200));

    expect(cache.purgeVoice('v_1')).toBe(2);
    expect(cache.get('a'.repeat(64))).toBeNull();
    expect(storage.exists(name('b'))).toBe(false);
    expect(cache.get('c'.repeat(64))).not.toBeNull();
    expect(cache.purgeVoice('v_1')).toBe(0);
  });
});

describe('AudioUrlSigner', () => {
  const KEY = 'unit-test-key-0001';
  const NOW = Date.UTC(2026, 10, 13, 9, 0, 0);
  const signer = (base = 'https://ai.example.test/v1', ttl = 300) =>
    new AudioUrlSigner(base, KEY, ttl);
  const parts = (audioUrl: string) => {
    const url = new URL(audioUrl);
    return {
      fileName: url.pathname.split('/').pop() ?? '',
      expires: url.searchParams.get('expires') ?? '',
      signature: url.searchParams.get('signature') ?? '',
    };
  };

  it('builds a link under the public address with an ISO expiry', () => {
    const signed = signer().sign(name('a'), NOW);
    expect(signed.expiresAt).toBe('2026-11-13T09:05:00.000Z');
    const url = new URL(signed.audioUrl);
    expect(url.origin + url.pathname).toBe(
      `https://ai.example.test/v1/audio/${name('a')}`,
    );
    expect(url.searchParams.get('expires')).toBe(String(NOW / 1000 + 300));
    expect(url.username + url.password).toBe('');
  });

  it('ignores trailing slashes in the public address', () => {
    expect(
      signer('https://ai.example.test/v1///').sign(name('a'), NOW).audioUrl,
    ).toBe(signer().sign(name('a'), NOW).audioUrl);
  });

  it('accepts its own link until it expires', () => {
    const { fileName, expires, signature } = parts(
      signer().sign(name('a'), NOW).audioUrl,
    );
    expect(signer().verify(fileName, expires, signature, NOW)).toBe(true);
    expect(signer().verify(fileName, expires, signature, NOW + 299_000)).toBe(
      true,
    );
    expect(signer().verify(fileName, expires, signature, NOW + 300_000)).toBe(
      false,
    );
  });

  it('rejects a link moved to another file or given a later expiry', () => {
    const { fileName, expires, signature } = parts(
      signer().sign(name('a'), NOW).audioUrl,
    );
    expect(signer().verify(name('b'), expires, signature, NOW)).toBe(false);
    expect(
      signer().verify(fileName, String(Number(expires) + 3600), signature, NOW),
    ).toBe(false);
  });

  it('rejects a tampered or foreign signature', () => {
    const { fileName, expires, signature } = parts(
      signer().sign(name('a'), NOW).audioUrl,
    );
    const flipped =
      (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1);
    expect(signer().verify(fileName, expires, flipped, NOW)).toBe(false);
    expect(signer().verify(fileName, expires, '', NOW)).toBe(false);
    expect(signer().verify(fileName, expires, 'short', NOW)).toBe(false);

    const other = new AudioUrlSigner(
      'https://ai.example.test/v1',
      'another-key-0002',
      300,
    );
    expect(other.verify(fileName, expires, signature, NOW)).toBe(false);
  });

  it.each([
    [undefined, '1', 'x'],
    [name('a'), undefined, 'x'],
    [name('a'), '1', undefined],
    [name('a'), ['1', '2'], 'x'],
    [name('a'), '1e9', 'x'],
    [name('a'), '-5', 'x'],
    ['../../etc/passwd', '9999999999', 'x'],
  ])('rejects malformed input %j', (fileName, expires, signature) => {
    expect(signer().verify(fileName, expires, signature, NOW)).toBe(false);
  });

  it('does not put the service key in the link', () => {
    expect(signer().sign(name('a'), NOW).audioUrl).not.toContain(KEY);
  });

  it('refuses to sign a name that is not an audio file', () => {
    expect(() => signer().sign('../secret.wav', NOW)).toThrow(
      'invalid audio file name',
    );
  });
});
