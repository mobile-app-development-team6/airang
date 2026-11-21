import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { createApiContext } from './support/api-context.mjs';
import { assertResponse } from './support/openapi-contract.mjs';
import { MockAiAdapter } from '../dist/ai/mock-ai.adapter.js';
import { seedCatalog } from '../dist/content/catalog-seed.js';
import {
  importPlaceResearch,
  readPlaceDataset,
} from '../dist/content/place-research.js';

/**
 * Walks every flow the app uses, the way the app calls it, and holds each
 * answer against the OpenAPI document the server publishes: the status has to
 * be a documented one and the body has to match its schema. Every create or
 * update the app can send twice is sent twice (and at the same moment), and
 * the rows are counted afterwards.
 */
function wav(seconds) {
  const b = Buffer.alloc(44 + 32000 * seconds);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(32000 * seconds, 40);
  return b;
}
const story = '20000000-0000-4000-8000-000000000001';
const play = '10000000-0000-4000-8000-000000000001';

describe('core flows against the published OpenAPI document', () => {
  let ctx, parent, partner, family, child, png;
  const password = 'test-password-only-123';
  /** Every answer that is not what the document says, collected instead of stopping at the first. */
  const mismatches = [];
  let checked = 0;
  const send = (method, path, user) => {
    const pending = request(ctx.http)[method](`/api/v1${path}`);
    return user
      ? pending.set('Authorization', `Bearer ${user.token}`)
      : pending;
  };
  const documented = (method, path, response) => {
    checked++;
    try {
      assertResponse(ctx.swagger, method, `/api/v1${path}`, response);
    } catch (error) {
      mismatches.push(error.message.split('\n')[0]);
    }
    return response;
  };
  /** One call: the expected status, and the documented shape. */
  const call = async (method, path, user, body, status) => {
    const pending = send(method, path, user);
    const response = await (body === undefined ? pending : pending.send(body));
    documented(method, path, response);
    if (response.status !== status)
      throw new Error(
        `${method.toUpperCase()} ${path}: expected ${status}, got ${response.status} ${JSON.stringify(response.body)}`,
      );
    return response.body;
  };
  /** The same request again after a lost response, and twice at once: one result, one row. */
  const twice = async (method, path, user, body, status) => {
    const first = await call(method, path, user, body, status);
    const again = await call(method, path, user, body, status);
    expect(again).toEqual(first);
    return first;
  };
  const together = async (method, path, user, body, status) => {
    const answers = await Promise.all([
      send(method, path, user).send(body),
      send(method, path, user).send(body),
    ]);
    for (const answer of answers) documented(method, path, answer);
    expect(answers.map((answer) => answer.status)).toEqual([status, status]);
    expect(answers[1].body).toEqual(answers[0].body);
    return answers[0].body;
  };
  const count = async (table, where = 'true', values = []) =>
    (
      await ctx.source.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${where}`,
        values,
      )
    )[0].n;
  const upload = (user, purpose, file, type, key = randomUUID()) =>
    send('post', `/families/${family.id}/media`, user)
      .field('purpose', purpose)
      .field('idempotencyKey', key)
      .attach('file', file, { filename: 'upload', contentType: type });

  beforeAll(async () => {
    ctx = await createApiContext('coreflows', {
      aiMode: 'mock',
      aiAdapter: new MockAiAdapter(),
    });
    await seedCatalog(ctx.source);
    await importPlaceResearch(ctx.source, readPlaceDataset());
    png = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#88aa66' },
    })
      .png()
      .toBuffer();
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('signs up, signs in, refreshes and reads the account', async () => {
    await call('get', '/auth/options', null, undefined, 200);
    const account = {
      email: 'flow-parent@example.test',
      password,
      displayName: '보호자',
    };
    const registered = await call('post', '/auth/register', null, account, 201);
    // A lost response cannot be replayed: the e-mail is the key, and the client signs in instead.
    expect(
      (await call('post', '/auth/register', null, account, 409)).code,
    ).toBe('EMAIL_EXISTS');
    expect(await count('users', 'email=$1', [account.email])).toBe(1);
    const session = await call(
      'post',
      '/auth/login',
      null,
      { email: account.email, password },
      200,
    );
    parent = { ...registered.user, token: session.accessToken };
    await call('get', '/users/me', parent, undefined, 200);
    await call('get', '/users/me/auth-methods', parent, undefined, 200);
    await call('get', '/users/me/consents', parent, undefined, 200);
    const renewed = await call(
      'post',
      '/auth/refresh',
      null,
      { refreshToken: session.refreshToken },
      200,
    );
    await call('get', '/users/me', parent, undefined, 401);
    parent.token = renewed.accessToken;
    await call('post', '/auth/logout', parent, undefined, 204);
    await call('get', '/users/me', parent, undefined, 401);
    parent.token = (
      await call(
        'post',
        '/auth/login',
        null,
        { email: account.email, password },
        200,
      )
    ).accessToken;
    await call('post', '/auth/login', null, { email: account.email }, 400);
    await call(
      'post',
      '/auth/login',
      null,
      { email: account.email, password: 'wrong-password-123' },
      401,
    );
    partner = await ctx.user('flow-partner');
  });

  it('creates a family, invites a partner and changes roles', async () => {
    const body = { name: '우리 가족', idempotencyKey: randomUUID() };
    family = await twice('post', '/families', parent, body, 201);
    await together('post', '/families', parent, body, 201);
    expect(await count('families', 'created_by=$1', [parent.id])).toBe(1);
    await call(
      'post',
      '/families',
      parent,
      { ...body, name: '다른 이름' },
      409,
    );
    await call('get', '/families', parent, undefined, 200);
    await call('get', `/families/${family.id}`, parent, undefined, 200);
    await call('get', `/families/${family.id}`, partner, undefined, 404);

    const key = randomUUID();
    const invite = await call(
      'post',
      `/families/${family.id}/invites`,
      parent,
      { idempotencyKey: key, role: 'member' },
      201,
    );
    // The token is shown once. A repeat of the key is refused instead of minting another.
    expect(
      (
        await call(
          'post',
          `/families/${family.id}/invites`,
          parent,
          { idempotencyKey: key, role: 'member' },
          409,
        )
      ).code,
    ).toBe('INVITE_ALREADY_CREATED');
    expect(await count('family_invites', 'family_id=$1', [family.id])).toBe(1);
    await call('get', `/families/${family.id}/invites`, parent, undefined, 200);
    await call(
      'get',
      `/families/${family.id}/invites/${invite.id}`,
      parent,
      undefined,
      200,
    );
    await call(
      'post',
      '/invites/preview',
      partner,
      { token: invite.token },
      200,
    );
    await twice(
      'post',
      '/invites/accept',
      partner,
      { token: invite.token },
      200,
    );
    expect(await count('family_members', 'family_id=$1', [family.id])).toBe(2);
    await call(
      'patch',
      `/families/${family.id}/members/${partner.id}`,
      parent,
      { role: 'owner' },
      204,
    );
    await call(
      'patch',
      `/families/${family.id}/members/${partner.id}`,
      parent,
      { role: 'member' },
      204,
    );
    await call(
      'delete',
      `/families/${family.id}/members/${parent.id}`,
      parent,
      undefined,
      409,
    );
  });

  it('registers a child and household supplies', async () => {
    const body = {
      nickname: '지우',
      birthDate: '2023-03-04',
      idempotencyKey: randomUUID(),
    };
    child = await twice(
      'post',
      `/families/${family.id}/children`,
      parent,
      body,
      201,
    );
    await together(
      'post',
      `/families/${family.id}/children`,
      parent,
      body,
      201,
    );
    expect(await count('children', 'family_id=$1', [family.id])).toBe(1);
    await call(
      'get',
      `/families/${family.id}/children`,
      partner,
      undefined,
      200,
    );
    await call(
      'get',
      `/families/${family.id}/children/${child.id}`,
      parent,
      undefined,
      200,
    );
    await call(
      'patch',
      `/families/${family.id}/children/${child.id}`,
      parent,
      { nickname: '지우야' },
      200,
    );
    await call(
      'patch',
      `/families/${family.id}/children/${child.id}`,
      partner,
      { nickname: '안 됨' },
      403,
    );
    const supply = {
      name: '종이컵',
      available: true,
      idempotencyKey: randomUUID(),
    };
    const saved = await twice(
      'post',
      `/families/${family.id}/supplies`,
      partner,
      supply,
      201,
    );
    await together(
      'post',
      `/families/${family.id}/supplies`,
      partner,
      supply,
      201,
    );
    expect(await count('supplies', 'family_id=$1', [family.id])).toBe(1);
    await call(
      'get',
      `/families/${family.id}/supplies`,
      parent,
      undefined,
      200,
    );
    await call(
      'patch',
      `/families/${family.id}/supplies/${saved.id}`,
      parent,
      { available: false },
      200,
    );
    await call(
      'patch',
      `/families/${family.id}/supplies/${saved.id}`,
      parent,
      { available: true },
      200,
    );
  });

  it('recommends a play and records it with a photo', async () => {
    const ask = {
      childId: child.id,
      minutes: 30,
      mood: '보통',
      space: '실내',
      idempotencyKey: randomUUID(),
    };
    const recommendation = await twice(
      'post',
      `/families/${family.id}/play-recommendations`,
      parent,
      ask,
      201,
    );
    await together(
      'post',
      `/families/${family.id}/play-recommendations`,
      parent,
      ask,
      201,
    );
    expect(
      await count('play_recommendations', 'family_id=$1', [family.id]),
    ).toBe(1);
    await call(
      'get',
      `/families/${family.id}/play-recommendations/${recommendation.id}`,
      parent,
      undefined,
      200,
    );
    await call('get', `/plays/${play}`, parent, undefined, 200);
    await call('get', '/content/plays', null, undefined, 200);

    const photoKey = randomUUID();
    const photo = documented(
      'post',
      `/families/${family.id}/media`,
      await upload(parent, 'image', png, 'image/png', photoKey).expect(201),
    ).body;
    expect(
      documented(
        'post',
        `/families/${family.id}/media`,
        await upload(parent, 'image', png, 'image/png', photoKey).expect(201),
      ).body.id,
    ).toBe(photo.id);
    expect(await count('media', 'family_id=$1', [family.id])).toBe(1);
    await call('get', `/media/${photo.id}`, partner, undefined, 200);
    documented(
      'get',
      `/media/${photo.id}/content`,
      await send('get', `/media/${photo.id}/content`, partner)
        .buffer(true)
        .parse((response, done) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200),
    );

    const record = {
      childId: child.id,
      kind: 'play',
      contentId: play,
      durationSeconds: 600,
      reaction: '즐거워요',
      memo: '컵을 다섯 개 쌓았어요.',
      happenedAt: new Date(Date.now() - 60000).toISOString(),
      photoMediaIds: [photo.id],
      idempotencyKey: randomUUID(),
    };
    const activity = await twice(
      'post',
      `/families/${family.id}/activities`,
      parent,
      record,
      201,
    );
    await together(
      'post',
      `/families/${family.id}/activities`,
      parent,
      record,
      201,
    );
    expect(await count('activities', 'family_id=$1', [family.id])).toBe(1);
    await call(
      'post',
      `/families/${family.id}/activities`,
      parent,
      { ...record, memo: '다른 내용' },
      409,
    );
    await call(
      'get',
      `/families/${family.id}/activities`,
      partner,
      undefined,
      200,
    );
    await call(
      'get',
      `/families/${family.id}/activities/${activity.id}`,
      partner,
      undefined,
      200,
    );
    const edit = { version: activity.version, memo: '고친 메모' };
    const edited = await call(
      'patch',
      `/families/${family.id}/activities/${activity.id}`,
      parent,
      edit,
      200,
    );
    expect(edited.version).toBe(activity.version + 1);
    // An update has no request key: the same request after a lost response is a version conflict.
    expect(
      (
        await call(
          'patch',
          `/families/${family.id}/activities/${activity.id}`,
          parent,
          edit,
          409,
        )
      ).code,
    ).toBe('VERSION_CONFLICT');
    await call(
      'get',
      `/families/${family.id}/dashboard`,
      parent,
      undefined,
      200,
    );
    await call(
      'get',
      `/families/${family.id}/weekly-report`,
      parent,
      undefined,
      200,
    );
  });

  it('finds places, keeps favourites and records an outing with a private review draft', async () => {
    const places = await call('get', '/places?limit=5', parent, undefined, 200);
    expect(places.items.length).toBeGreaterThan(0);
    const place = places.items[0];
    await call('get', '/places/areas', parent, undefined, 200);
    await call('get', `/places/${place.id}`, parent, undefined, 200);
    await call('get', '/content/places', null, undefined, 200);
    await call(
      'get',
      `/families/${family.id}/place-recommendations?childId=${child.id}`,
      parent,
      undefined,
      200,
    );
    for (const path of [
      `/users/me/favorites/${place.id}`,
      `/families/${family.id}/favorite-places/${place.id}`,
    ]) {
      await call('put', path, parent, undefined, 204);
      await call('put', path, parent, undefined, 204);
      await call('get', path, parent, undefined, 200);
    }
    expect(
      await count('family_place_favorites', 'family_id=$1', [family.id]),
    ).toBe(1);
    await call('get', '/users/me/favorites', parent, undefined, 200);
    await call(
      'get',
      `/families/${family.id}/favorite-places`,
      partner,
      undefined,
      200,
    );
    const outing = {
      childId: child.id,
      contentId: place.id,
      durationSeconds: 3600,
      reaction: '괜찮아요',
      memo: '그늘이 많았어요.',
      photoMediaIds: [],
      idempotencyKey: randomUUID(),
    };
    const visit = await twice(
      'post',
      `/families/${family.id}/outings`,
      parent,
      outing,
      201,
    );
    await together(
      'post',
      `/families/${family.id}/outings`,
      parent,
      outing,
      201,
    );
    expect(
      await count('activities', "family_id=$1 AND kind='outing'", [family.id]),
    ).toBe(1);
    await call(
      'get',
      `/families/${family.id}/review-policy`,
      parent,
      undefined,
      200,
    );
    const draft = {
      activityId: visit.id,
      title: '그늘이 많은 곳',
      body: '아이와 걷기 좋았어요.',
      neighborhood: '동작구',
      photoMediaIds: [],
      idempotencyKey: randomUUID(),
    };
    await twice(
      'post',
      `/families/${family.id}/review-drafts`,
      parent,
      draft,
      201,
    );
    expect(await count('public_reviews', 'family_id=$1', [family.id])).toBe(1);
    await call(
      'get',
      `/families/${family.id}/activities/${visit.id}/review`,
      parent,
      undefined,
      200,
    );
    for (const path of [
      `/users/me/favorites/${place.id}`,
      `/families/${family.id}/favorite-places/${place.id}`,
    ]) {
      await call('delete', path, parent, undefined, 204);
      await call('delete', path, parent, undefined, 204);
    }
  });

  it('reads a story, keeps the position and shares a sentence recording', async () => {
    await call('get', '/stories?limit=5', parent, undefined, 200);
    const book = await call('get', `/stories/${story}`, parent, undefined, 200);
    const start = { childId: child.id, idempotencyKey: randomUUID() };
    const base = `/families/${family.id}/stories/${story}`;
    const session = await twice(
      'post',
      `${base}/reading-sessions`,
      parent,
      start,
      201,
    );
    await together('post', `${base}/reading-sessions`, parent, start, 201);
    expect(
      await count('story_reading_sessions', 'family_id=$1', [family.id]),
    ).toBe(1);
    let version = session.version;
    let seconds = 0;
    for (const sentence of book.sentences) {
      seconds += 5;
      const step = {
        version,
        position: sentence.position,
        elapsedSeconds: seconds,
        idempotencyKey: randomUUID(),
      };
      const moved = await twice(
        'put',
        `/reading-sessions/${session.id}/progress`,
        parent,
        step,
        200,
      );
      expect(moved.version).toBe(version + 1);
      version = moved.version;
    }
    await call(
      'get',
      `/reading-sessions/${session.id}`,
      parent,
      undefined,
      200,
    );
    await call(
      'get',
      `/reading-sessions/${session.id}`,
      partner,
      undefined,
      404,
    );
    const finish = { reaction: '즐거워요', memo: '끝까지 읽었어요.' };
    const done = await twice(
      'post',
      `/reading-sessions/${session.id}/completions`,
      parent,
      finish,
      200,
    );
    expect(done.activityId).toBeTruthy();
    expect(
      await count('activities', "family_id=$1 AND kind='story'", [family.id]),
    ).toBe(1);
    await call(
      'put',
      `/reading-sessions/${session.id}/progress`,
      parent,
      {
        version,
        position: 0,
        elapsedSeconds: seconds + 1,
        idempotencyKey: randomUUID(),
      },
      409,
    );

    const clip = documented(
      'post',
      `/families/${family.id}/media`,
      await upload(partner, 'recording', wav(1), 'audio/wav').expect(201),
    ).body;
    const share = {
      sentenceId: book.sentences[0].sentenceId,
      mediaId: clip.id,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    };
    const recording = await twice(
      'post',
      `${base}/recordings`,
      partner,
      share,
      201,
    );
    expect(await count('story_recordings', 'family_id=$1', [family.id])).toBe(
      1,
    );
    await call('get', `${base}/recordings`, parent, undefined, 200);
    await call('delete', `/media/${clip.id}`, partner, undefined, 204);
    await call(
      'delete',
      `/story-recordings/${recording.id}`,
      partner,
      undefined,
      204,
    );
    await call(
      'delete',
      `/story-recordings/${recording.id}`,
      partner,
      undefined,
      204,
    );
  });

  it('registers a voice and prepares, retries and re-prepares the family story', async () => {
    const sampleKey = randomUUID();
    const sample = documented(
      'post',
      `/families/${family.id}/media`,
      await upload(parent, 'voice', wav(60), 'audio/wav', sampleKey).expect(
        201,
      ),
    ).body;
    const enroll = {
      sampleMediaId: sample.id,
      consent: true,
      shareWithFamily: true,
      idempotencyKey: randomUUID(),
    };
    const voice = await twice(
      'post',
      `/families/${family.id}/voices`,
      parent,
      enroll,
      202,
    );
    await together(
      'post',
      `/families/${family.id}/voices`,
      parent,
      enroll,
      202,
    );
    expect(await count('voice_profiles', 'family_id=$1', [family.id])).toBe(1);
    await call('get', `/families/${family.id}/voices`, partner, undefined, 200);
    expect(
      (await call('get', `/voices/${voice.id}`, parent, undefined, 200)).state,
    ).toBe('ready');
    await call('post', `/voices/${voice.id}/retry`, parent, undefined, 409);

    const base = `/families/${family.id}/stories/${story}`;
    const casting = await call(
      'get',
      `${base}/casting`,
      parent,
      undefined,
      200,
    );
    const book = await call('get', `/stories/${story}`, parent, undefined, 200);
    const cast = {
      version: casting.version,
      assignments: book.roles.map((role) => ({
        roleId: role.roleId,
        memberId: parent.id,
      })),
    };
    await call('put', `${base}/casting`, parent, cast, 200);
    // A cast has a version, not a request key: the same save again is a conflict to re-read.
    await call('put', `${base}/casting`, parent, cast, 409);

    const ask = { idempotencyKey: randomUUID() };
    const job = await twice('post', `${base}/jobs`, parent, ask, 202);
    await together('post', `${base}/jobs`, parent, ask, 202);
    expect(
      (
        await call(
          'post',
          `${base}/jobs`,
          partner,
          { idempotencyKey: randomUUID() },
          202,
        )
      ).id,
    ).toBe(job.id);
    expect(await count('story_jobs', 'family_id=$1', [family.id])).toBe(1);
    expect(await count('story_job_attempts', 'job_id=$1', [job.id])).toBe(1);
    expect(
      (await call('get', `/story-jobs/${job.id}`, partner, undefined, 200))
        .state,
    ).toBe('completed');
    // Nothing failed, so a retry changes nothing; the same retry twice is one request.
    const again = { idempotencyKey: randomUUID() };
    await twice('post', `/story-jobs/${job.id}/retry`, parent, again, 202);
    expect(await count('story_job_attempts', 'job_id=$1', [job.id])).toBe(1);

    await ctx.source.query(
      "UPDATE story_jobs SET expires_at=now()-interval '1 second' WHERE id=$1",
      [job.id],
    );
    expect(
      await call('get', `/story-jobs/${job.id}`, parent, undefined, 200),
    ).toMatchObject({ state: 'invalidated', errorCode: 'CACHE_EXPIRED' });
    await call(
      'post',
      `/story-jobs/${job.id}/retry`,
      parent,
      { idempotencyKey: randomUUID() },
      409,
    );
    const fresh = await call(
      'post',
      `${base}/jobs`,
      parent,
      { idempotencyKey: randomUUID() },
      202,
    );
    expect(fresh.id).not.toBe(job.id);
    expect(fresh.state).toBe('completed');

    expect(
      (await call('delete', `/voices/${voice.id}`, parent, undefined, 200))
        .state,
    ).toBe('deleted');
    await call('delete', `/voices/${voice.id}`, parent, undefined, 200);
    expect(
      (await call('get', `/story-jobs/${fresh.id}`, parent, undefined, 200))
        .state,
    ).toBe('invalidated');
    await call(
      'post',
      `${base}/jobs`,
      parent,
      { idempotencyKey: randomUUID() },
      409,
    );
  });

  it('saves the profile and settings and removes the account', async () => {
    await call('get', '/users/me/profile', parent, undefined, 200);
    await call(
      'patch',
      '/users/me/profile',
      parent,
      { addressAs: '엄마', neighborhood: '동작구' },
      200,
    );
    await call('patch', '/users/me', parent, { displayName: '새 이름' }, 200);
    await call('get', '/users/me/settings', parent, undefined, 200);
    const settings = { notificationsEnabled: false, locale: 'ko' };
    await twice('patch', '/users/me/settings', parent, settings, 200);

    // The last owner hands the family over first.
    await call('delete', '/users/me', parent, { password, confirm: true }, 409);
    await call(
      'delete',
      '/users/me',
      parent,
      { password: 'wrong-password-123', confirm: true },
      401,
    );
    await call(
      'patch',
      `/families/${family.id}/members/${partner.id}`,
      parent,
      { role: 'owner' },
      204,
    );
    const receipt = await call(
      'delete',
      '/users/me',
      parent,
      { password, confirm: true },
      202,
    );
    // The response carries the only receipt; a repeat finds no session any more.
    await call('delete', '/users/me', parent, { password, confirm: true }, 401);
    documented(
      'get',
      `/account-deletions/${receipt.id}`,
      await send('get', `/account-deletions/${receipt.id}`)
        .set('X-Deletion-Receipt', receipt.receipt)
        .expect(200),
    );
    await call(
      'post',
      '/auth/login',
      null,
      { email: 'flow-parent@example.test', password },
      401,
    );
    expect(await count('users', 'id=$1', [parent.id])).toBe(0);
    // The partner keeps the family and its shared records.
    await call('get', `/families/${family.id}`, partner, undefined, 200);
    await call(
      'get',
      `/families/${family.id}/activities`,
      partner,
      undefined,
      200,
    );
  });

  it('answered every call with a documented status and a body matching its schema', () => {
    expect(mismatches).toEqual([]);
    console.log(
      `core flows: ${checked} responses checked against the OpenAPI document`,
    );
    expect(checked).toBeGreaterThan(150);
  });
});
