import { afterEach, describe, expect, it } from '@jest/globals';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { HttpAiAdapter } from '../dist/ai/http-ai.adapter.js';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { DisabledAiAdapter } from '../dist/ai/disabled-ai.adapter.js';

const voiceRequest = {
  familyId: 'family_1',
  sampleMediaId: 'media_1',
  idempotencyKey: 'voice_request_1',
};
const synthesis = (voiceId) => ({
  familyId: 'family_1',
  storyId: 'story_1',
  idempotencyKey: 'synthesis_1',
  sentences: [
    { sentenceId: 'sentence_1', text: '안녕하세요.', voiceId },
    { sentenceId: 'sentence_2', text: '함께 읽어요.', voiceId },
  ],
});

describe('explicit AI simulator', () => {
  it('keeps an unconfigured adapter unavailable instead of returning simulated success', async () => {
    const disabled = new DisabledAiAdapter();
    await expect(disabled.registerVoice(voiceRequest)).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    await expect(disabled.getJob('job_1')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });
  it.each(['success', 'queued', 'partial', 'failed'])(
    'models %s, duplicate requests and in-flight resubmission',
    async (scenario) => {
      const mock = new MockAiAdapter(scenario);
      const voice = await mock.registerVoice(voiceRequest);
      expect(await mock.registerVoice(voiceRequest)).toEqual(voice);
      const input = synthesis(voice.voiceId);
      const [first, duplicate] = await Promise.all([
        mock.synthesize(input),
        mock.synthesize(input),
      ]);
      expect(first).toEqual(duplicate);
      expect(first.status).toBe(
        {
          success: 'completed',
          queued: 'queued',
          partial: 'partial',
          failed: 'failed',
        }[scenario],
      );
      if (scenario === 'partial')
        expect(first.sentences.map((s) => s.status)).toEqual([
          'completed',
          'failed',
        ]);
      first.sentences.length = 0;
      expect((await mock.getJob(duplicate.jobId)).sentences).toHaveLength(2);
      await expect(
        mock.synthesize({ ...input, storyId: 'changed' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    },
  );
  it('models pending and failed voice registration', async () => {
    expect(
      (await new MockAiAdapter('voice-pending').registerVoice(voiceRequest))
        .status,
    ).toBe('pending');
    expect(
      (await new MockAiAdapter('voice-failed').registerVoice(voiceRequest))
        .status,
    ).toBe('failed');
  });
  it('cancellation prevents late and repeated registration from resurrecting a voice', async () => {
    const mock = new MockAiAdapter();
    await mock.cancelVoiceRegistration(voiceRequest);
    await expect(mock.registerVoice(voiceRequest)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const input = { ...voiceRequest, idempotencyKey: 'another_key' };
    const voice = await mock.registerVoice(input);
    await mock.cancelVoiceRegistration(input);
    expect((await mock.getVoice(voice.voiceId)).status).toBe('deleted');
  });
  it('keeps family idempotency namespaces separate', async () => {
    const mock = new MockAiAdapter();
    const first = await mock.registerVoice(voiceRequest);
    const other = await mock.registerVoice({
      ...voiceRequest,
      familyId: 'other_family',
    });
    expect(first.voiceId).not.toBe(other.voiceId);
    await expect(
      mock.registerVoice({ ...voiceRequest, sampleMediaId: 'different' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('makes deletion idempotent and models deletion failure and timeout', async () => {
    const mock = new MockAiAdapter();
    const voice = await mock.registerVoice(voiceRequest);
    expect((await mock.deleteVoice(voice.voiceId)).status).toBe('deleted');
    expect((await mock.deleteVoice(voice.voiceId)).status).toBe('deleted');
    await expect(
      mock.synthesize(synthesis(voice.voiceId)),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const failing = new MockAiAdapter('delete-failed');
    const existing = await failing.registerVoice(voiceRequest);
    await expect(failing.deleteVoice(existing.voiceId)).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      retryable: true,
    });
    expect((await failing.getVoice(existing.voiceId)).status).toBe('ready');
    await expect(
      new MockAiAdapter('timeout').registerVoice(voiceRequest),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    await expect(mock.getJob('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
  it('rejects malformed, duplicate or excessive sentences before submission', async () => {
    const mock = new MockAiAdapter();
    for (const input of [
      { ...synthesis('voice_1'), sentences: [] },
      {
        ...synthesis('voice_1'),
        sentences: Array(501).fill(synthesis('voice_1').sentences[0]),
      },
      {
        ...synthesis('voice_1'),
        sentences: [
          synthesis('voice_1').sentences[0],
          synthesis('voice_1').sentences[0],
        ],
      },
    ]) {
      await expect(mock.synthesize(input)).rejects.toMatchObject({
        code: 'INVALID_REQUEST',
      });
    }
    await expect(mock.getVoice('../unsafe')).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });
});

describe('HTTP adapter with a real local HTTP contract fixture', () => {
  const servers = new Set();
  async function adapter(handler, options = {}) {
    const server = createServer(handler);
    servers.add(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return new HttpAiAdapter({
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      apiKey: 'test-only',
      audioHosts: ['audio.example.test'],
      allowLocalHttp: true,
      retries: 0,
      timeoutMs: 200,
      ...options,
    });
  }
  function json(response, value, status = 200) {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(value));
  }
  afterEach(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    servers.clear();
  });

  it('sends service credentials and a stable idempotency key across bounded 5xx retries', async () => {
    const calls = [];
    const client = await adapter(
      (request, response) => {
        calls.push({
          path: request.url,
          auth: request.headers.authorization,
          key: request.headers['idempotency-key'],
        });
        if (calls.length === 1) return json(response, {}, 503);
        json(response, {
          voiceId: 'voice_1',
          status: 'ready',
          ignored: 'not returned',
        });
      },
      { retries: 1 },
    );
    expect(await client.registerVoice(voiceRequest)).toEqual({
      voiceId: 'voice_1',
      status: 'ready',
    });
    expect(calls).toEqual(
      Array(2).fill({
        path: '/v1/voices',
        auth: 'Bearer test-only',
        key: 'voice_request_1',
      }),
    );
  });
  it.each([
    [401, 'AUTH_FAILED'],
    [403, 'AUTH_FAILED'],
    [404, 'NOT_FOUND'],
    [409, 'CONFLICT'],
    [400, 'INVALID_REQUEST'],
  ])('maps %s without retries', async (status, code) => {
    let calls = 0;
    const client = await adapter(
      (_request, response) => {
        calls++;
        json(response, { sensitive: 'must not appear in error' }, status);
      },
      { retries: 2 },
    );
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code,
      message: code,
    });
    expect(calls).toBe(1);
  });
  it('bounds retry attempts for rate limiting', async () => {
    let calls = 0;
    const client = await adapter(
      (_request, response) => {
        calls++;
        json(response, {}, 429);
      },
      { retries: 1 },
    );
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(calls).toBe(2);
  });
  it('preserves safe AI voice failure codes', async () => {
    const failed = await adapter((_request, response) =>
      json(response, { voiceId: 'voice_1', status: 'failed', errorCode: 'QUOTA_EXCEEDED' }),
    );
    expect(await failed.getVoice('voice_1')).toEqual({
      voiceId: 'voice_1', status: 'failed', errorCode: 'QUOTA_EXCEEDED',
    });
    const short = await adapter((_request, response) =>
      json(response, { code: 'SAMPLE_TOO_SHORT' }, 400),
    );
    await expect(short.registerVoice(voiceRequest)).rejects.toMatchObject({ code: 'SAMPLE_TOO_SHORT' });
    let calls = 0;
    const silent = await adapter((_request, response) => {
      calls++;
      json(response, { code: 'SAMPLE_NOT_SPEECH' }, 400);
    });
    await expect(silent.registerVoice(voiceRequest)).rejects.toMatchObject({
      code: 'SAMPLE_NOT_SPEECH',
      retryable: false,
    });
    expect(calls).toBe(1);
    const unknown = await adapter((_request, response) =>
      json(response, { code: 'SOMETHING_NEW' }, 400),
    );
    await expect(unknown.registerVoice(voiceRequest)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });
  it('aborts a stalled response and keeps timeout distinct', async () => {
    const client = await adapter(() => {}, { timeoutMs: 20 });
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });
  it('gives voice registration its own, longer limit', async () => {
    const slow = (_request, response) =>
      setTimeout(
        () => json(response, { voiceId: 'voice_1', status: 'ready' }),
        150,
      );
    const client = await adapter(slow, {
      timeoutMs: 40,
      registerTimeoutMs: 2000,
      retries: 0,
    });
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    expect(await client.registerVoice(voiceRequest)).toEqual({
      voiceId: 'voice_1',
      status: 'ready',
    });
    // Setting only the general limit keeps registration on it, as before the option existed.
    const single = await adapter(slow, { timeoutMs: 40, retries: 0 });
    await expect(single.registerVoice(voiceRequest)).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    // A registration limit below the general one is raised to it.
    const raised = await adapter(slow, {
      timeoutMs: 2000,
      registerTimeoutMs: 40,
      retries: 0,
    });
    expect((await raised.registerVoice(voiceRequest)).status).toBe('ready');
  });
  it('waits the configured base delay, doubled, between retries', async () => {
    const times = [];
    const client = await adapter(
      (_request, response) => {
        times.push(Date.now());
        json(response, {}, 503);
      },
      { retries: 2, retryBaseMs: 120 },
    );
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(times).toHaveLength(3);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(110);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(230);
  });
  it.each([
    { timeoutMs: 0 },
    { timeoutMs: 60001 },
    { registerTimeoutMs: 60001 },
    { retries: 4 },
    { retryBaseMs: -1 },
    { retryBaseMs: 5001 },
  ])('refuses limits outside the supported range: %j', async (options) => {
    await expect(adapter(() => {}, options)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });
  it.each([
    { voiceId: 'wrong_id', status: 'ready' },
    { voiceId: 'voice_1', status: 'unknown' },
    null,
  ])('rejects malformed/mismatched voice responses: %j', async (value) => {
    const client = await adapter((_request, response) => json(response, value));
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });
  it('rejects invalid JSON and oversized response bodies', async () => {
    let calls = 0;
    const client = await adapter((_request, response) => {
      calls++;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(calls === 1 ? '{bad' : ' '.repeat(1024 * 1024 + 1));
    });
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });
  it('refuses redirects instead of forwarding credentials', async () => {
    const client = await adapter((_request, response) => {
      response.writeHead(302, { location: 'https://other.example.test' });
      response.end();
    });
    await expect(client.getVoice('voice_1')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });
  it('validates sentence results, strips extras and rejects unsafe media hosts', async () => {
    let result = {
      jobId: 'job_1',
      status: 'completed',
      sentences: synthesis('voice_1').sentences.map((sentence) => ({
        sentenceId: sentence.sentenceId,
        status: 'completed',
        audioUrl: `https://audio.example.test/${sentence.sentenceId}.wav`,
        privateField: 'must not leak',
      })),
    };
    const client = await adapter((_request, response) =>
      json(response, result),
    );
    expect(
      (await client.synthesize(synthesis('voice_1'))).sentences[0],
    ).not.toHaveProperty('privateField');
    result.sentences[0].audioUrl = 'http://127.0.0.1/private';
    await expect(client.getJob('job_1')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
    result = {
      jobId: 'job_1',
      status: 'completed',
      sentences: [
        { sentenceId: 'sentence_1', status: 'failed', errorCode: 'FAILED' },
      ],
    };
    await expect(client.getJob('job_1')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });
  it('requires explicit secure endpoint configuration', () => {
    expect(
      () =>
        new HttpAiAdapter({
          baseUrl: 'http://example.test',
          apiKey: 'key',
          audioHosts: ['audio.example.test'],
        }),
    ).toThrow();
    expect(
      () =>
        new HttpAiAdapter({
          baseUrl: 'https://user:pass@example.test',
          apiKey: 'key',
          audioHosts: ['audio.example.test'],
        }),
    ).toThrow();
    expect(
      () =>
        new HttpAiAdapter({
          baseUrl: 'https://example.test',
          apiKey: '',
          audioHosts: ['audio.example.test'],
        }),
    ).toThrow();
  });
  it('cancels a registration by stable request ID when its external voice ID is unknown', async () => {
    const client = await adapter((request, response) => {
      expect(request.method).toBe('DELETE');
      expect(request.url).toBe('/v1/voice-registrations/voice_request_1');
      json(response, { requestId: 'voice_request_1', status: 'cancelled' });
    });
    await expect(
      client.cancelVoiceRegistration(voiceRequest),
    ).resolves.toBeUndefined();
  });
});
