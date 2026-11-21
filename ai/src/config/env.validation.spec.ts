import { validateEnvironment } from './env.validation.js';

const KEY = 'unit-test-key-0001';

describe('validateEnvironment', () => {
  it('applies defaults when only the service key is set', () => {
    expect(validateEnvironment({ AI_SERVICE_KEY: KEY })).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      AI_SERVICE_KEY: KEY,
      VOICE_PROVIDER: 'disabled',
      AI_DATABASE_PATH: '.data/ai.sqlite',
      VOICE_SAMPLE_MIN_SECONDS: 60,
      VOICE_SAMPLE_MAX_SECONDS: 120,
      VOICE_REGISTER_WAIT_MS: 1000,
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
      KEEP_AWAKE_MINUTES: 0,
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

  it.each(['1', '10', '14'])('reads KEEP_AWAKE_MINUTES=%s', (value) => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY, KEEP_AWAKE_MINUTES: value }),
    ).toMatchObject({ KEEP_AWAKE_MINUTES: Number(value) });
  });

  it.each([
    // The host sleeps after 15 minutes, so 15 would not keep it awake.
    ['KEEP_AWAKE_MINUTES', '15'],
    ['KEEP_AWAKE_MINUTES', '-1'],
    ['KEEP_AWAKE_MINUTES', '2.5'],
    ['KEEP_AWAKE_MINUTES', 'on'],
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
    ).toThrow('STORY_WRITER must be disabled, mock, or openai');
  });

  describe('with STORY_WRITER=openai', () => {
    const VENDOR_KEY = 'unit-test-only-openai-key-0001';
    const chosen = {
      AI_SERVICE_KEY: KEY,
      STORY_WRITER: 'openai',
      OPENAI_API_KEY: VENDOR_KEY,
    };

    it('applies the defaults when only the key is set', () => {
      expect(validateEnvironment(chosen)).toMatchObject({
        STORY_WRITER: 'openai',
        OPENAI_API_KEY: VENDOR_KEY,
        OPENAI_MODEL: 'gpt-6-luna',
        OPENAI_BASE_URL: 'https://api.openai.com',
        OPENAI_REASONING_EFFORT: 'none',
        STORY_WRITER_TIMEOUT_MS: 3000,
      });
    });

    it('is allowed in production', () => {
      expect(
        validateEnvironment({
          ...chosen,
          NODE_ENV: 'production',
          AI_SERVICE_KEY: 'p'.repeat(32),
          AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
        }).STORY_WRITER,
      ).toBe('openai');
    });

    it('reads the model, address, and effort', () => {
      expect(
        validateEnvironment({
          ...chosen,
          OPENAI_MODEL: 'gpt-6.2-sol',
          OPENAI_BASE_URL: 'https://eu.api.openai.com',
          OPENAI_REASONING_EFFORT: 'low',
        }),
      ).toMatchObject({
        OPENAI_MODEL: 'gpt-6.2-sol',
        OPENAI_BASE_URL: 'https://eu.api.openai.com',
        OPENAI_REASONING_EFFORT: 'low',
      });
    });

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['too short', 'sk-short-key'],
      ['written with a space', 'sk-has a space in the key value'],
      ['too long', 'k'.repeat(513)],
      ['a number', 12345678901234567890],
    ])('rejects a key that is %s', (_, apiKey) => {
      expect(() =>
        validateEnvironment({ ...chosen, OPENAI_API_KEY: apiKey }),
      ).toThrow('OPENAI_API_KEY is required for STORY_WRITER=openai');
    });

    it('takes a key as long as the ones OpenAI issues', () => {
      const long = `sk-proj-${'k'.repeat(156)}`;
      expect(
        validateEnvironment({ ...chosen, OPENAI_API_KEY: long }).OPENAI_API_KEY,
      ).toBe(long);
    });

    it('does not put a rejected key in the message', () => {
      const secret = 'sk-secret with spaces that must stay out';
      try {
        validateEnvironment({ ...chosen, OPENAI_API_KEY: secret });
        throw new Error('expected validation to fail');
      } catch (error) {
        expect((error as Error).message).not.toContain(secret);
      }
    });

    it.each(['GPT 6 Luna', 'g', '../models', '', 'gpt_6/luna'])(
      'rejects the model %j',
      (model) => {
        expect(() =>
          validateEnvironment({ ...chosen, OPENAI_MODEL: model }),
        ).toThrow('OPENAI_MODEL must be a model id such as gpt-6-luna');
      },
    );

    it.each([
      'gpt-6-luna',
      'gpt-6.1-terra',
      'gpt-5.4-mini-2026-03-17',
      'ft:gpt-6-luna:team',
    ])('takes the model %j', (model) => {
      expect(
        validateEnvironment({ ...chosen, OPENAI_MODEL: model }).OPENAI_MODEL,
      ).toBe(model);
    });

    it.each([
      'http://api.openai.com',
      'http://192.168.0.10:8080',
      'https://api.openai.com/v1',
      'https://user:pass@api.openai.com',
      'https://api.openai.com?x=1',
      'ftp://api.openai.com',
      'api.openai.com',
      1,
    ])('rejects the address %j', (baseUrl) => {
      expect(() =>
        validateEnvironment({ ...chosen, OPENAI_BASE_URL: baseUrl }),
      ).toThrow('OPENAI_BASE_URL must be an https origin');
    });

    it('takes plain http only for this machine, and never in production', () => {
      const local = 'http://127.0.0.1:4020';
      expect(
        validateEnvironment({ ...chosen, OPENAI_BASE_URL: local })
          .OPENAI_BASE_URL,
      ).toBe(local);
      expect(() =>
        validateEnvironment({
          ...chosen,
          NODE_ENV: 'production',
          AI_SERVICE_KEY: 'p'.repeat(32),
          AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
          OPENAI_BASE_URL: local,
        }),
      ).toThrow('OPENAI_BASE_URL must be an https origin');
    });

    it.each(['None', 'max', 'fast', '', 0])(
      'rejects the effort %j',
      (effort) => {
        expect(() =>
          validateEnvironment({ ...chosen, OPENAI_REASONING_EFFORT: effort }),
        ).toThrow(
          'OPENAI_REASONING_EFFORT must be one of none, minimal, low, medium, high',
        );
      },
    );
  });

  it('ignores OpenAI settings while another writer is chosen', () => {
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        STORY_WRITER: 'mock',
        OPENAI_API_KEY: 'x',
        OPENAI_MODEL: 'not a model',
        OPENAI_BASE_URL: 'not a url',
        OPENAI_REASONING_EFFORT: 'soon',
      }),
    ).toMatchObject({
      STORY_WRITER: 'mock',
      OPENAI_MODEL: 'gpt-6-luna',
      OPENAI_BASE_URL: 'https://api.openai.com',
      OPENAI_REASONING_EFFORT: 'none',
    });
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
        ELEVENLABS_MODEL: 'eleven_v4_turbo',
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
      ELEVENLABS_MODEL: 'eleven_v4_turbo',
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

describe('ALLOW_LOCAL_AUDIO_LINKS', () => {
  it('is off unless asked for', () => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY }).ALLOW_LOCAL_AUDIO_LINKS,
    ).toBe(false);
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        ALLOW_LOCAL_AUDIO_LINKS: 'false',
      }).ALLOW_LOCAL_AUDIO_LINKS,
    ).toBe(false);
  });

  it('is read as a boolean', () => {
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        ALLOW_LOCAL_AUDIO_LINKS: 'true',
      }).ALLOW_LOCAL_AUDIO_LINKS,
    ).toBe(true);
  });

  it.each(['yes', '1', ''])('rejects %j', (value) => {
    expect(() =>
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        ALLOW_LOCAL_AUDIO_LINKS: value,
      }),
    ).toThrow('ALLOW_LOCAL_AUDIO_LINKS must be true or false');
  });

  it('is refused in production, where the address is https anyway', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        AI_SERVICE_KEY: 'p'.repeat(40),
        AUDIO_PUBLIC_BASE_URL: 'https://ai.example.test/v1',
        ALLOW_LOCAL_AUDIO_LINKS: 'true',
      }),
    ).toThrow('ALLOW_LOCAL_AUDIO_LINKS is not allowed in production');
  });
});

describe('MOCK_FAIL_TEXT', () => {
  it('is empty unless set', () => {
    expect(validateEnvironment({ AI_SERVICE_KEY: KEY }).MOCK_FAIL_TEXT).toBe(
      '',
    );
  });

  it('keeps the text and refuses an overlong one', () => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY, MOCK_FAIL_TEXT: '작은 곰이' })
        .MOCK_FAIL_TEXT,
    ).toBe('작은 곰이');
    expect(() =>
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        MOCK_FAIL_TEXT: 'x'.repeat(201),
      }),
    ).toThrow('MOCK_FAIL_TEXT must be at most 200 characters');
  });
});

describe('whole-number settings', () => {
  it('treats an empty line of an env file as not set', () => {
    // TTS_RETRY_BASE_MS= used to become 0: retries that do not wait.
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        PORT: '',
        TTS_RETRY_BASE_MS: '',
        AUDIO_URL_TTL_SECONDS: ' ',
        KEEP_AWAKE_MINUTES: '',
      }),
    ).toMatchObject({
      PORT: 4000,
      TTS_RETRY_BASE_MS: 1000,
      AUDIO_URL_TTL_SECONDS: 300,
      KEEP_AWAKE_MINUTES: 0,
    });
  });

  it('still reads an explicit zero', () => {
    expect(
      validateEnvironment({ AI_SERVICE_KEY: KEY, TTS_RETRY_BASE_MS: '0' }),
    ).toMatchObject({ TTS_RETRY_BASE_MS: 0 });
  });

  it.each(['0x40', '1e2', '64.0', '6_4', '+64', 'sixty'])(
    'rejects AUDIO_URL_TTL_SECONDS=%s, which is not plain digits',
    (value) => {
      expect(() =>
        validateEnvironment({
          AI_SERVICE_KEY: KEY,
          AUDIO_URL_TTL_SECONDS: value,
        }),
      ).toThrow('AUDIO_URL_TTL_SECONDS must be an integer between 30 and 3600');
    },
  );

  it('reads the ElevenLabs time limit the same way', () => {
    const elevenLabs = {
      AI_SERVICE_KEY: KEY,
      VOICE_PROVIDER: 'elevenlabs',
      ELEVENLABS_API_KEY: 'k'.repeat(32),
    };
    expect(
      validateEnvironment({ ...elevenLabs, ELEVENLABS_TIMEOUT_MS: '' }),
    ).toMatchObject({ ELEVENLABS_TIMEOUT_MS: 30000 });
    expect(() =>
      validateEnvironment({ ...elevenLabs, ELEVENLABS_TIMEOUT_MS: '3e4' }),
    ).toThrow('ELEVENLABS_TIMEOUT_MS');
  });
});

describe('the path of AUDIO_PUBLIC_BASE_URL', () => {
  it.each(['https://ai.example.test', 'https://ai.example.test/audio'])(
    'refuses to start with %s, whose links would all answer 404',
    (value) => {
      expect(() =>
        validateEnvironment({
          AI_SERVICE_KEY: KEY,
          AUDIO_PUBLIC_BASE_URL: value,
        }),
      ).toThrow('does not end with /v1');
    },
  );

  it('refuses it also where local links are allowed', () => {
    expect(() =>
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        ALLOW_LOCAL_AUDIO_LINKS: 'true',
        AUDIO_PUBLIC_BASE_URL: 'http://127.0.0.1:4877',
      }),
    ).toThrow('Set AUDIO_PUBLIC_BASE_URL to http://127.0.0.1:4877/v1.');
  });

  it('takes a trailing slash and a path in front', () => {
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        AUDIO_PUBLIC_BASE_URL: 'https://proxy.example.test/airang/v1/',
      }),
    ).toMatchObject({
      AUDIO_PUBLIC_BASE_URL: 'https://proxy.example.test/airang/v1/',
    });
  });
});

describe('VOICE_RECORDS_DURABLE', () => {
  it('is on unless the host says otherwise', () => {
    expect(validateEnvironment({ AI_SERVICE_KEY: KEY })).toMatchObject({
      VOICE_RECORDS_DURABLE: true,
    });
  });

  it('is read as a boolean', () => {
    expect(
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        VOICE_RECORDS_DURABLE: 'false',
      }),
    ).toMatchObject({ VOICE_RECORDS_DURABLE: false });
  });

  it.each(['no', '0', ''])('rejects %j', (value) => {
    expect(() =>
      validateEnvironment({
        AI_SERVICE_KEY: KEY,
        VOICE_RECORDS_DURABLE: value,
      }),
    ).toThrow('VOICE_RECORDS_DURABLE must be true or false');
  });
});
