import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApiContext } from './support/api-context.mjs';
describe('outing catalog boundaries and real manual record storage', () => {
  let ctx, owner, outsider, family, child;
  const place = randomUUID();
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const rec = (suffix = '', user = owner) =>
    auth(
      'get',
      `/families/${family.id}/place-recommendations?childId=${child.id}${suffix}`,
      user,
    );
  beforeAll(async () => {
    ctx = await createApiContext('outings');
    owner = await ctx.user('owner');
    outsider = await ctx.user('outsider');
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
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('reports absent real place data explicitly and still stores manually authored outings', async () => {
    const response = (await rec().expect(200)).body;
    expect(response.items).toEqual([]);
    expect(response.catalogAvailable).toBe(false);
    expect(response.liveProviderConnected).toBe(false);
    expect(response.emptyReason).toBe('PLACE_DATA_NOT_CONFIGURED');
    const input = {
      childId: child.id,
      title: 'Our park walk',
      neighborhood: '광진구',
      durationSeconds: 125,
      reaction: '즐거워요',
      idempotencyKey: randomUUID(),
    };
    const saved = (
      await auth('post', `/families/${family.id}/outings`)
        .send(input)
        .expect(201)
    ).body;
    expect(saved.kind).toBe('outing');
    expect(saved.durationSeconds).toBe(125);
    expect(
      (
        await auth('post', `/families/${family.id}/outings`)
          .send(input)
          .expect(201)
      ).body.id,
    ).toBe(saved.id);
    expect(
      (
        await ctx.source.query(
          'SELECT kind,title FROM activities WHERE id=$1',
          [saved.id],
        )
      )[0],
    ).toEqual({ kind: 'outing', title: input.title });
  });
  it('saves a manual family visit once and shows it under each participating child', async () => {
    const sibling = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: '동생',
          birthDate: '2023-08-14',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    const visit = {
      childId: child.id,
      additionalChildIds: [sibling.id],
      title: '우리 동네 산책길',
      durationSeconds: 1800,
      reaction: '즐거워요',
      memo: '둘이 함께 걸었어요.',
      neighborhood: '상도동',
      happenedAt: '2024-10-20T15:00:00Z',
      idempotencyKey: randomUUID(),
    };
    const save = () =>
      auth('post', `/families/${family.id}/outings`).send(visit).expect(201);
    const saved = (await save()).body;
    expect(saved.childIds).toEqual([child.id, sibling.id]);
    expect((await save()).body.id).toBe(saved.id);
    for (const id of saved.childIds) {
      const page = await auth('get', `/families/${family.id}/activities`)
        .query({ kind: 'outing', childId: id })
        .expect(200);
      expect(page.body.items.filter((row) => row.id === saved.id)).toHaveLength(
        1,
      );
    }
  });
  it('filters isolated test fixtures by server age and neighborhood and provides place detail', async () => {
    await ctx.source.query(
      `INSERT INTO catalog_items(id,kind,title,description,min_age_months,max_age_months,duration_minutes,neighborhood,details,source,development_only,published) VALUES($1,'place','Fixture museum','Isolated HTTP test fixture',24,72,60,'테스트동','{}','test fixture only',true,true),($2,'place','Older-child fixture','Isolated HTTP test fixture',100,120,60,'테스트동','{}','test fixture only',true,true)`,
      [place, randomUUID()],
    );
    const response = (
      await rec('&neighborhood=' + encodeURIComponent('테스트동')).expect(200)
    ).body;
    expect(response.items).toHaveLength(1);
    expect(response.items[0].id).toBe(place);
    expect((await auth('get', '/places').expect(200)).body.items).toHaveLength(
      2,
    );
    expect(response.liveProviderConnected).toBe(false);
    expect(
      (await auth('get', `/places/${place}`).expect(200)).body.source,
    ).toBe('test fixture only');
    expect(
      (await rec('&maxDurationMinutes=10').expect(200)).body.items,
    ).toEqual([]);
  });
  it('rejects foreign access and forged age while preserving manual record kind', async () => {
    await rec('', outsider).expect(404);
    await rec('&ageMonths=4').expect(400);
    await rec('&limit=101').expect(400);
    await auth('get', `/places/${randomUUID()}`).expect(404);
    await auth('post', `/families/${family.id}/outings`)
      .send({
        kind: 'play',
        childId: child.id,
        title: 'Forged',
        durationSeconds: 10,
        reaction: '괜찮아요',
        idempotencyKey: randomUUID(),
      })
      .expect(400);
  });
  it('stores both children on one outing and checks the recommended age range for both', async () => {
    const baby = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Baby',
          birthDate: new Date().toISOString().slice(0, 10),
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    const together = (await rec('&additionalChildIds=' + baby.id).expect(200))
      .body;
    expect(together.items).toEqual([]);
    await rec('&additionalChildIds=' + randomUUID()).expect(404);
    const saved = (
      await auth('post', `/families/${family.id}/outings`)
        .send({
          childId: child.id,
          additionalChildIds: [baby.id],
          contentId: place,
          durationSeconds: 600,
          reaction: '즐거워요',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    expect(saved.childIds).toEqual([child.id, baby.id]);
  });
});
