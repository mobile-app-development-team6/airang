import { audioAddressWarning, validateEnvironment } from './env.validation.js';

const KEY = 'unit-test-key-0001';

describe('validateEnvironment', () => {
  it('applies defaults when only the service key is set', () => {
    expect(validateEnvironment({ AI_SERVICE_KEY: KEY })).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      AI_SERVICE_KEY: KEY,
      VOICE_PROVIDER: 'disabled',
      AI_DATABASE_PATH: '.data/ai.sqlite',
      VOICE_SAMPLE_MIN_SECONDS: 5,
      VOICE_SAMPLE_MAX_SECONDS: 120,
      VOICE_REGISTER_WAIT_MS: 3000,
    });
  });

  it('reads the voice limits as numbers', () => {
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        AI_DATABASE_PATH: ':memory:',
        VOICE_SAMPLE_MIN_SECONDS: '5',
        VOICE_SAMPLE_MAX_SECONDS: '60',
        VOICE_REGISTER_WAIT_MS: '0',
      }),
    ).toMatchObject({
      AI_DATABASE_PATH: ':memory:',
      VOICE_SAMPLE_MIN_SECONDS: 5,
      VOICE_SAMPLE_MAX_SECONDS: 60,
      VOICE_REGISTER_WAIT_MS: 0,
    });
  });

  it.each([
    ['VOICE_SAMPLE_MIN_SECONDS', '0'],
    ['VOICE_SAMPLE_MIN_SECONDS', '2.5'],
    ['VOICE_SAMPLE_MAX_SECONDS', '301'],
    ['VOICE_REGISTER_WAIT_MS', '5000'],
    ['VOICE_REGISTER_WAIT_MS', '-1'],
    ['VOICE_REGISTER_WAIT_MS', 'soon'],
  ])('rejects %s=%s', (name, value) => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, [name]: value }),
    ).toThrow(name);
  });

  it('rejects a minimum sample length above the maximum', () => {
    expect(() =>
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        VOICE_SAMPLE_MIN_SECONDS: '90',
        VOICE_SAMPLE_MAX_SECONDS: '60',
      }),
    ).toThrow('must not exceed');
  });

  it('defaults the audio settings from the port', () => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY, PORT: '4100' }),
    ).toMatchObject({
      AI_AUDIO_DIR: '.data/audio',
      AUDIO_PUBLIC_BASE_URL: 'http://localhost:4100/v1',
      AUDIO_URL_TTL_SECONDS: 300,
      TTS_CONCURRENCY: 3,
      TTS_RETRY_BASE_MS: 1000,
      JOB_SUBMIT_WAIT_MS: 1000,
      STORY_WRITER: 'disabled',
      MOCK_SYNTHESIS_DELAY_MS: 0,
      STORY_WRITER_TIMEOUT_MS: 3000,
    });
  });

  it.each([
    'ai.example.test/v1',
    'ftp://ai.example.test/v1',
    'https://user:pass@ai.example.test/v1',
    'https://ai.example.test/v1?x=1',
    'https://ai.example.test/v1#top',
    '',
  ])('rejects the public audio address %j', (value) => {
    expect(() =>
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        AUDIO_PUBLIC_BASE_URL: value,
      }),
    ).toThrow('AUDIO_PUBLIC_BASE_URL');
  });

  it('requires an https audio address in production', () => {
    const production = {
      AI_SERVICE_KEY: 'p'.repeat(32),
      NODE_ENV: 'production',
    };
    expect(() => validateEnvironment(production)).toThrow(
      'must use https in production',
    );
    expect(() =>
      validateEnvironment({
        ...production,
        AUDIO_PUBLIC_BASE_URL: 'http://ai.example.test/v1',
      }),
    ).toThrow('must use https in production');
  });

  it.each([
    ['AUDIO_URL_TTL_SECONDS', '29'],
    ['AUDIO_URL_TTL_SECONDS', '3601'],
    ['TTS_CONCURRENCY', '0'],
    ['TTS_CONCURRENCY', '11'],
    ['TTS_RETRY_BASE_MS', '-1'],
    ['TTS_RETRY_BASE_MS', '10001'],
    ['JOB_SUBMIT_WAIT_MS', '4501'],
    ['JOB_SUBMIT_WAIT_MS', '-1'],
    ['MOCK_SYNTHESIS_DELAY_MS', '-1'],
    ['MOCK_SYNTHESIS_DELAY_MS', '10001'],
    ['STORY_WRITER_TIMEOUT_MS', '99'],
    ['STORY_WRITER_TIMEOUT_MS', '4501'],
    ['STORY_WRITER_TIMEOUT_MS', 'soon'],
  ])('rejects %s=%s', (name, value) => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, [name]: value }),
    ).toThrow(name);
  });

  it('accepts the mock story writer outside production only', () => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY, STORY_WRITER: 'mock' }),
    ).toMatchObject({ STORY_WRITER: 'mock' });
    expect(() =>
      validateEnvironment({
        AI_SERVICE_KEY: 'p'.repeat(32),
        NODE_ENV: 'production',
        AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
        STORY_WRITER: 'mock',
      }),
    ).toThrow('STORY_WRITER=mock is not allowed in production');
  });

  it('rejects an unknown story writer', () => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, STORY_WRITER: 'gpt' }),
    ).toThrow('STORY_WRITER must be disabled or mock');
  });

  it('rejects an empty audio folder', () => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, AI_AUDIO_DIR: ' ' }),
    ).toThrow('AI_AUDIO_DIR');
  });

  it('rejects an empty database path', () => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, AI_DATABASE_PATH: ' ' }),
    ).toThrow('AI_DATABASE_PATH');
  });

  it('accepts the mock voice provider outside production', () => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY, VOICE_PROVIDER: 'mock' })
        .VOICE_PROVIDER,
    ).toBe('mock');
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        NODE_ENV: 'test',
        VOICE_PROVIDER: 'mock',
      }).VOICE_PROVIDER,
    ).toBe('mock');
  });

  it('refuses the mock voice provider in production', () => {
    const production = {
      AI_SERVICE_KEY: 'p'.repeat(32),
      NODE_ENV: 'production',
      AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
    };
    expect(() =>
      validateEnvironment({ ...production, VOICE_PROVIDER: 'mock' }),
    ).toThrow('not allowed in production');
    expect(validateEnvironment(production).VOICE_PROVIDER).toBe('disabled');
  });

  it.each(['ElevenLabs', 'openai', 'Mock', '', 1])(
    'rejects an unknown voice provider %j',
    (provider) => {
      expect(() =>
        validateEnvironment({ AI_SERVICE_KEY: KEY, VOICE_PROVIDER: provider }),
      ).toThrow('VOICE_PROVIDER must be disabled, mock, or elevenlabs');
    },
  );

  describe('with VOICE_PROVIDER=elevenlabs', () => {
    const VENDOR_KEY = 'unit-test-only-elevenlabs-key';
    const chosen = {
      AI_SERVICE_KEY: KEY,
      VOICE_PROVIDER: 'elevenlabs',
      ELEVENLABS_API_KEY: VENDOR_KEY,
    };

    it('applies the defaults when only the key is set', () => {
      expect(validateEnvironment(chosen)).toMatchObject({
        VOICE_PROVIDER: 'elevenlabs',
        ELEVENLABS_API_KEY: VENDOR_KEY,
        ELEVENLABS_MODEL: 'eleven_multilingual_v2',
        ELEVENLABS_BASE_URL: 'https://api.elevenlabs.io',
        ELEVENLABS_TIMEOUT_MS: 30000,
      });
    });

    it('is allowed in production', () => {
      expect(
        validateEnvironment({
          ...chosen,
          NODE_ENV: 'production',
          AI_SERVICE_KEY: 'p'.repeat(32),
          AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
        }).VOICE_PROVIDER,
      ).toBe('elevenlabs');
    });

    it('reads the model, address, and time limit', () => {
      expect(
        validateEnvironment({
          ...chosen,
          ELEVENLABS_MODEL: 'eleven_flash_v2_5',
          ELEVENLABS_BASE_URL: 'https://api.eu.residency.elevenlabs.io',
          ELEVENLABS_TIMEOUT_MS: '60000',
        }),
      ).toMatchObject({
        ELEVENLABS_MODEL: 'eleven_flash_v2_5',
        ELEVENLABS_BASE_URL: 'https://api.eu.residency.elevenlabs.io',
        ELEVENLABS_TIMEOUT_MS: 60000,
      });
    });

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['too short', 'short-key'],
      ['written with a space', 'has a space in the key value'],
      ['too long', 'k'.repeat(257)],
      ['a number', 1234567890123456],
    ])('rejects a key that is %s', (_, apiKey) => {
      expect(() =>
        validateEnvironment({ ...chosen, ELEVENLABS_API_KEY: apiKey }),
      ).toThrow('ELEVENLABS_API_KEY is required for VOICE_PROVIDER=elevenlabs');
    });

    it('does not put a rejected key in the message', () => {
      const secret = 'secret with spaces that must stay out';
      try {
        validateEnvironment({ ...chosen, ELEVENLABS_API_KEY: secret });
        throw new Error('expected validation to fail');
      } catch (error) {
        expect((error as Error).message).not.toContain(secret);
      }
    });

    it.each(['Eleven Multilingual', 'v2', '../models', ''])(
      'rejects the model %j',
      (model) => {
        expect(() =>
          validateEnvironment({ ...chosen, ELEVENLABS_MODEL: model }),
        ).toThrow('ELEVENLABS_MODEL must be a model id');
      },
    );

    it.each([
      'http://api.elevenlabs.io',
      'http://192.168.0.10:8080',
      'https://api.elevenlabs.io/v1',
      'https://user:pass@api.elevenlabs.io',
      'https://api.elevenlabs.io?x=1',
      'ftp://api.elevenlabs.io',
      'api.elevenlabs.io',
    ])('rejects the address %j', (baseUrl) => {
      expect(() =>
        validateEnvironment({ ...chosen, ELEVENLABS_BASE_URL: baseUrl }),
      ).toThrow('ELEVENLABS_BASE_URL must be an https origin');
    });

    it('takes plain http only for this machine, and never in production', () => {
      const local = 'http://127.0.0.1:4010';
      expect(
        validateEnvironment({ ...chosen, ELEVENLABS_BASE_URL: local })
          .ELEVENLABS_BASE_URL,
      ).toBe(local);
      expect(
        validateEnvironment({
          ...chosen,
          ELEVENLABS_BASE_URL: 'http://localhost:4010',
        }).ELEVENLABS_BASE_URL,
      ).toBe('http://localhost:4010');
      expect(() =>
        validateEnvironment({
          ...chosen,
          NODE_ENV: 'production',
          AI_SERVICE_KEY: 'p'.repeat(32),
          AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
          ELEVENLABS_BASE_URL: local,
        }),
      ).toThrow('ELEVENLABS_BASE_URL must be an https origin');
    });

    it.each(['999', '120001', '1500.5', 'soon'])(
      'rejects the time limit %j',
      (timeoutMs) => {
        expect(() =>
          validateEnvironment({ ...chosen, ELEVENLABS_TIMEOUT_MS: timeoutMs }),
        ).toThrow('ELEVENLABS_TIMEOUT_MS must be an integer');
      },
    );
  });

  it('ignores ElevenLabs settings while another provider is chosen', () => {
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        VOICE_PROVIDER: 'mock',
        ELEVENLABS_API_KEY: 'x',
        ELEVENLABS_BASE_URL: 'not a url',
        ELEVENLABS_TIMEOUT_MS: 'soon',
      }),
    ).toMatchObject({
      VOICE_PROVIDER: 'mock',
      ELEVENLABS_MODEL: 'eleven_multilingual_v2',
      ELEVENLABS_BASE_URL: 'https://api.elevenlabs.io',
      ELEVENLABS_TIMEOUT_MS: 30000,
    });
  });

  it('converts PORT to a number', () => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY, PORT: '4100' }).PORT,
    ).toBe(4100);
  });

  it.each(['0', '65536', '40.5', 'abc'])('rejects PORT=%s', (port) => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, PORT: port }),
    ).toThrow('PORT');
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, NODE_ENV: 'staging' }),
    ).toThrow('NODE_ENV');
  });

  it.each([undefined, '', 42])('refuses to start with key %s', (key) => {
    expect(() => validateEnvironment({ AI_SERVICE_KEY: key })).toThrow(
      'AI_SERVICE_KEY is required',
    );
  });

  it.each([
    'has space in the key',
    'line\nbreak-in-the-key',
    '한글키는허용하지않습니다열여섯자',
  ])('rejects a key that is not plain ASCII: %j', (key) => {
    expect(() => validateEnvironment({ AI_SERVICE_KEY: key })).toThrow(
      'printable ASCII',
    );
  });

  it('rejects a short key', () => {
    expect(() => validateEnvironment({ AI_SERVICE_KEY: 'short-key' })).toThrow(
      '16-256 characters',
    );
  });

  it('requires a longer key in production', () => {
    expect(() =>
      validateEnvironment({ AI_SERVICE_KEY: KEY, NODE_ENV: 'production' }),
    ).toThrow('32-256 characters');
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: 'p'.repeat(32),
        NODE_ENV: 'production',
        AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
      }).NODE_ENV,
    ).toBe('production');
  });

  it('never puts the key value in an error message', () => {
    const secret = 'too short!';
    try {
      validateEnvironment({ AI_SERVICE_KEY: secret });
      throw new Error('expected validation to fail');
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});

describe('audioAddressWarning', () => {
  it('warns about an http audio address, which the backend refuses', () => {
    expect(audioAddressWarning('http://localhost:4000/v1')).toContain(
      'not https',
    );
    expect(audioAddressWarning('http://192.168.0.10:4000/v1')).toContain(
      'INVALID_RESPONSE',
    );
  });

  it('says nothing about an https address', () => {
    expect(audioAddressWarning('https://ai.example.test/v1')).toBeNull();
  });

  it('warns about the default address', () => {
    const env = validateEnvironment({ AI_SERVICE_KEY: 'unit-test-key-0001' });
    expect(
      audioAddressWarning(env.AUDIO_PUBLIC_BASE_URL as string),
    ).not.toBeNull();
  });
});
