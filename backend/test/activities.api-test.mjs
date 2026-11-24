import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { createApiContext } from './support/api-context.mjs';
import { seedCatalog, catalogSeed } from '../dist/content/catalog-seed.js';
describe('persistent activities, author permissions and optimistic concurrency', () => {
  let ctx, owner, member, outsider, family, child, photo, foreignPhoto, record;
  const key = randomUUID();
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const api = (method, path = '', user = owner) =>
    auth(method, `/families/${family.id}/activities${path}`, user);
  const input = (extra = {}) => ({
    kind: 'play',
    childId: child.id,
    contentId: catalogSeed[0].id,
    durationSeconds: 62,
    reaction: '즐거워요',
    memo: '함께 놀았어요',
    photoMediaIds: [photo.id],
    idempotencyKey: key,
    ...extra,
  });
  beforeAll(async () => {
    ctx = await createApiContext('activities');
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    outsider = await ctx.user('outsider');
    await seedCatalog(ctx.source);
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    child = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Child',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    const invite = (
      await auth('post', `/families/${family.id}/invites`)
        .send({ idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await auth('post', '/invites/accept', member)
      .send({ token: invite.token })
      .expect(200);
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    const upload = (f, user) =>
      auth('post', `/families/${f}/media`, user)
        .field('purpose', 'image')
        .field('idempotencyKey', randomUUID())
        .attach('file', png, {
          filename: 'test.png',
          contentType: 'image/png',
        });
    photo = (await upload(family.id, owner).expect(201)).body;
    const otherFamily = (
      await auth('post', '/families', outsider)
        .send({ name: 'Other', idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    foreignPhoto = (await upload(otherFamily.id, outsider).expect(201)).body;
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('persists one activity for concurrent retries and uses trusted immutable metadata', async () => {
    const results = await Promise.all([
      api('post').send(input()),
      api('post').send(input()),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    record = results[0].body;
    expect(results[1].body.id).toBe(record.id);
    expect(record.durationSeconds).toBe(62);
    expect(record.title).toBe(catalogSeed[0].title);
    expect(record.childName).toBe('Child');
    expect(record.authorId).toBe(owner.id);
    expect(record.authorName).toBe('owner');
    expect(record.photoMediaIds).toEqual([photo.id]);
    expect(record.version).toBe(1);
    expect(
      await ctx.source.query('SELECT * FROM activities WHERE creation_key=$1', [
        key,
      ]),
    ).toHaveLength(1);
    await api('post')
      .send(input({ memo: 'Changed' }))
      .expect(409);
  });
  it('rejects spoofed metadata, foreign photos/children and invalid event data', async () => {
    for (const extra of [
      { authorId: outsider.id },
      { childName: 'Forged' },
      { durationSeconds: 0 },
      { memo: 'x'.repeat(201) },
      { photoMediaIds: [photo.id, photo.id] },
      { happenedAt: '2999-01-01T00:00:00Z' },
      { happenedAt: '2020-01-01T00:00:00Z' },
    ])
      await api('post')
        .send(input({ idempotencyKey: randomUUID(), ...extra }))
        .expect(400);
    await api('post')
      .send(input({ childId: randomUUID(), idempotencyKey: randomUUID() }))
      .expect(404);
    await api('post')
      .send(
        input({
          photoMediaIds: [foreignPhoto.id],
          idempotencyKey: randomUUID(),
        }),
      )
      .expect(400);
    await api('get', `/${record.id}`, outsider).expect(404);
  });
  it('preserves exact seconds and snapshots, rejects nonauthors and serializes versioned updates', async () => {
    await api('get', `/${record.id}`, member).expect(200);
    await api('patch', `/${record.id}`, member)
      .send({ version: 1, memo: 'Not author' })
      .expect(403);
    await api('delete', `/${record.id}?version=1`, member).expect(403);
    await api('patch', `/${record.id}`)
      .send({ version: 1, title: 'Changed' })
      .expect(400);
    const updated = (
      await api('patch', `/${record.id}`)
        .send({ version: 1, memo: 'Updated', photoMediaIds: [] })
        .expect(200)
    ).body;
    expect(updated.durationSeconds).toBe(62);
    expect(updated.createdAt).toBe(record.createdAt);
    expect(updated.title).toBe(record.title);
    expect(updated.photoMediaIds).toEqual([]);
    expect(updated.version).toBe(2);
    await api('patch', `/${record.id}`)
      .send({ version: 1, memo: 'Stale' })
      .expect(409);
    const results = await Promise.all([
      api('patch', `/${record.id}`).send({ version: 2, memo: 'One' }),
      api('patch', `/${record.id}`).send({ version: 2, memo: 'Two' }),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    await auth('patch', '/users/me')
      .send({ displayName: 'New display' })
      .expect(200);
    await auth('patch', `/families/${family.id}/children/${child.id}`)
      .send({ nickname: 'New child' })
      .expect(200);
    const fetched = (await api('get', `/${record.id}`).expect(200)).body;
    expect(fetched.authorName).toBe('owner');
    expect(fetched.childName).toBe('Child');
    expect(fetched.version).toBe(3);
  });
  it('supports manual memories/outings and stable filtered cursor pagination', async () => {
    await api('post')
      .send({
        kind: 'memory',
        childId: child.id,
        title: 'Cooking together',
        durationSeconds: 90,
        reaction: '괜찮아요',
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    await api('post')
      .send({
        kind: 'outing',
        childId: child.id,
        title: 'Park walk',
        neighborhood: '광진구',
        durationSeconds: 120,
        reaction: '즐거워요',
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    const first = (await api('get', '?limit=2').expect(200)).body;
    const second = (
      await api('get', `?limit=2&cursor=${first.nextCursor}`).expect(200)
    ).body;
    expect(
      new Set([...first.items, ...second.items].map((i) => i.id)).size,
    ).toBe(3);
    expect(second.nextCursor).toBeNull();
    expect(
      (await api('get', '?kind=outing').expect(200)).body.items,
    ).toHaveLength(1);
    await api('get', '?cursor=malformed').expect(400);
    await api('get', '?limit=101').expect(400);
    await api('get', '?from=2026-12-01&to=2026-11-01').expect(400);
  });
  it('soft deletes with version checks and never resurrects a deleted creation key', async () => {
    await api('delete', `/${record.id}?version=1`).expect(409);
    await api('delete', `/${record.id}?version=3`).expect(204);
    await api('delete', `/${record.id}?version=3`).expect(204);
    await api('get', `/${record.id}`).expect(404);
    await api('post').send(input()).expect(409);
    expect((await api('get').expect(200)).body.items).toHaveLength(2);
    expect(
      (
        await ctx.source.query(
          'SELECT deleted_at FROM activities WHERE id=$1',
          [record.id],
        )
      )[0].deleted_at,
    ).not.toBeNull();
  });
  it('keeps duplicate-file upload IDs unique in the eventual activity request', async () => {
    const bytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#123456' },
    })
      .png()
      .toBuffer();
    const uploadKey = randomUUID();
    const ids = [];
    for (const filename of ['original.png', 'copy.png']) {
      const r = await auth('post', `/families/${family.id}/media`)
        .field('purpose', 'image')
        .field('idempotencyKey', uploadKey)
        .attach('file', bytes, { filename, contentType: 'image/png' })
        .expect(201);
      ids.push(r.body.id);
    }
    expect(ids[0]).toBe(ids[1]);
    const activityKey = randomUUID();
    const body = input({ idempotencyKey: activityKey, photoMediaIds: ids });
    await api('post').send(body).expect(400);
    const r = await api('post')
      .send({ ...body, photoMediaIds: [...new Set(ids)] })
      .expect(201);
    expect(r.body.photoMediaIds).toHaveLength(1);
    expect(
      await ctx.source.query(
        'SELECT id FROM activities WHERE creation_key=$1',
        [activityKey],
      ),
    ).toHaveLength(1);
  });
  it('normalizes Seoul, Los Angeles and Auckland offsets to one persisted instant and Seoul day', async () => {
    const timeKey = randomUUID();
    const ids = [];
    for (const happenedAt of [
      '2026-11-01T00:30:00+09:00',
      '2026-10-31T08:30:00-07:00',
      '2026-11-01T04:30:00+13:00',
    ]) {
      const r = await api('post')
        .send(input({ happenedAt, idempotencyKey: timeKey, photoMediaIds: [] }))
        .expect(201);
      expect(r.body.happenedAt).toBe('2026-10-31T15:30:00.000Z');
      ids.push(r.body.id);
    }
    expect(new Set(ids).size).toBe(1);
    const [day] = await ctx.source.query(
      "SELECT to_char(happened_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS day FROM activities WHERE id=$1",
      [ids[0]],
    );
    expect(day.day).toBe('2026-11-01');
    await api('post')
      .send(
        input({
          happenedAt: new Date(Date.now() + 6 * 60000).toISOString(),
          idempotencyKey: randomUUID(),
          photoMediaIds: [],
        }),
      )
      .expect(400);
    await api('post')
      .send(
        input({
          happenedAt: '2022-03-03T23:30:00+09:00',
          idempotencyKey: randomUUID(),
          photoMediaIds: [],
        }),
      )
      .expect(400);
  });
  it('uses actual recent activity and reaction history in play ranking', async () => {
    await api('post')
      .send(
        input({
          idempotencyKey: randomUUID(),
          reaction: '아쉬워요',
          photoMediaIds: [],
        }),
      )
      .expect(201);
    const recommendation = (
      await auth('post', `/families/${family.id}/play-recommendations`)
        .send({
          childId: child.id,
          minutes: 20,
          materials: ['종이컵', '종이', '크레용'],
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    expect(recommendation.items.at(-1).id).toBe(catalogSeed[0].id);
    expect(recommendation.items.at(-1).score).toBeGreaterThanOrEqual(15);
  });
  it('stores one shared activity, includes each child in queries and safely replays a group save', async () => {
    const sibling = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Sibling',
          birthDate: '2023-01-01',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    const body = input({
      additionalChildIds: [sibling.id],
      idempotencyKey: randomUUID(),
    });
    const saved = (await api('post').send(body).expect(201)).body;
    expect(saved.childIds).toEqual([child.id, sibling.id]);
    await api('post')
      .send({
        ...body,
        additionalChildIds: [child.id.toUpperCase()],
        idempotencyKey: randomUUID(),
      })
      .expect(404);
    expect(saved.childName).toBe('New child · Sibling');
    expect((await api('post').send(body).expect(201)).body.id).toBe(saved.id);
    const page = (await api('get', `?childId=${sibling.id}`).expect(200)).body;
    expect(page.items.map((item) => item.id)).toEqual([saved.id]);
    await api('post')
      .send({
        ...body,
        additionalChildIds: [],
        idempotencyKey: body.idempotencyKey,
      })
      .expect(409);
    await api('post')
      .send({
        ...body,
        additionalChildIds: [randomUUID()],
        idempotencyKey: randomUUID(),
      })
      .expect(404);
  });
});
