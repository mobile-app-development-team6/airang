import { describe, expect, it } from 'vitest';
import {
  audioAddressProblem,
  audioLinkHost,
  audioPathProblem,
  parseAudioHosts,
} from './audio-address.js';

describe('audioPathProblem', () => {
  it.each([
    'https://ai.example.test/v1',
    'https://ai.example.test/v1/',
    'http://localhost:4000/v1',
    'https://proxy.example.test/airang/v1',
  ])('finds nothing wrong with %s', (address) => {
    expect(audioPathProblem(address)).toBeNull();
  });

  it.each([
    ['https://ai.example.test', 'https://ai.example.test/v1'],
    ['https://ai.example.test/', 'https://ai.example.test/v1'],
    ['http://127.0.0.1:4877', 'http://127.0.0.1:4877/v1'],
    ['https://ai.example.test/v2', 'https://ai.example.test/v2/v1'],
    ['https://ai.example.test/v1/audio', 'https://ai.example.test/v1/audio/v1'],
    ['https://ai.example.test/xv1', 'https://ai.example.test/xv1/v1'],
  ])('says what %s is missing', (address, suggestion) => {
    const problem = audioPathProblem(address);
    expect(problem).toContain('does not end with /v1');
    expect(problem).toContain('404');
    expect(problem).toContain(`Set AUDIO_PUBLIC_BASE_URL to ${suggestion}.`);
  });

  it('comes first among the problems of an address', () => {
    // An https address on the right host and port passed every other check.
    expect(
      audioAddressProblem('https://ai.example.test', ['ai.example.test']),
    ).toContain('does not end with /v1');
  });
});

describe('audioAddressProblem', () => {
  it('finds nothing wrong with an https address on the default port', () => {
    expect(audioAddressProblem('https://ai.example.test/v1')).toBeNull();
    expect(audioAddressProblem('https://ai.example.test:443/v1')).toBeNull();
  });

  it('names the setting when the address is http', () => {
    const problem = audioAddressProblem('http://localhost:4000/v1');
    expect(problem).toContain('AUDIO_PUBLIC_BASE_URL is http://localhost:4000');
    expect(problem).toContain('not https');
    expect(problem).toContain('AI_AUDIO_HOSTS');
    expect(audioAddressProblem('http://192.168.0.10:4000/v1')).not.toBeNull();
  });

  it('names the setting when an https address uses another port', () => {
    const problem = audioAddressProblem('https://localhost:8443/v1');
    expect(problem).toContain('AUDIO_PUBLIC_BASE_URL');
    expect(problem).toContain('port 8443');
  });

  it('names the backend setting when its host list misses the host', () => {
    const problem = audioAddressProblem('https://ai.example.test/v1', [
      'audio.example.invalid',
    ]);
    expect(problem).toContain("backend's AI_AUDIO_HOSTS");
    expect(problem).toContain('audio.example.invalid');
    expect(problem).toContain('ai.example.test');
    expect(audioAddressProblem('https://ai.example.test/v1', [])).toContain(
      'empty',
    );
  });

  it('finds nothing wrong when the backend lists the host', () => {
    expect(
      audioAddressProblem('https://ai.example.test/v1', [
        'other.example.test',
        'ai.example.test',
      ]),
    ).toBeNull();
  });

  it('reports the scheme before the host list', () => {
    expect(
      audioAddressProblem('http://localhost:4000/v1', ['localhost']),
    ).toContain('not https');
  });
});

describe('audioLinkHost', () => {
  it('is the host without scheme, port or path', () => {
    expect(audioLinkHost('https://Ai.Example.Test/v1')).toBe('ai.example.test');
    expect(audioLinkHost('http://localhost:4000/v1')).toBe('localhost');
  });
});

describe('parseAudioHosts', () => {
  it('reads the list the way the backend does', () => {
    expect(parseAudioHosts(' a.example.test, b.example.test ,,')).toEqual([
      'a.example.test',
      'b.example.test',
    ]);
    expect(parseAudioHosts('')).toEqual([]);
  });
});
