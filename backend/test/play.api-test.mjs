import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { seedCatalog, catalogSeed } from '../dist/content/catalog-seed.js';
describe('server-derived family play recommendations', () => {
  let ctx, owner, outsider, family, child, recommendation;
  const key = randomUUID();
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const recommend = (input = {}, user = owner) =>
    auth('post', `/families/${family.id}/play-recommendations`, user).send({
      childId: child.id,
      minutes: 20,
      idempotencyKey: randomUUID(),
      ...input,
    });
  beforeAll(async () => {
    ctx = await createApiContext('play');
    owner = await ctx.user('owner');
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
    await auth('post', `/families/${family.id}/supplies`)
      .send({ name: '종이컵', available: true, idempotencyKey: randomUUID() })
      .expect(201);
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('derives age and household supplies from DB and persists ranked explanations', async () => {
    recommendation = (
      await recommend({ mood: '활발', idempotencyKey: key }).expect(201)
    ).body;
    expect(recommendation.method).toBe('rule-based-v1');
    expect(recommendation.conditions.ageMonths).toBeGreaterThanOrEqual(24);
    expect(recommendation.items).toHaveLength(2);
    expect(recommendation.items[0].id).toBe(catalogSeed[1].id);
    expect(recommendation.items[0].reasons).toContain('MOOD_MATCH');
    expect(recommendation.items.some((i) => i.id === catalogSeed[2].id)).toBe(
      false,
    );
    expect(recommendation.conditions.materials).toContain('종이컵');
    expect(
      (
        await auth(
          'get',
          `/families/${family.id}/play-recommendations/${recommendation.id}`,
        ).expect(200)
      ).body,
    ).toEqual(recommendation);
    expect(
      (await auth('get', `/plays/${catalogSeed[0].id}`).expect(200)).body
        .details.steps,
    ).toHaveLength(3);
  });
  it('serializes repeated requests without duplicate recommendations and rejects changed payload', async () => {
    const results = await Promise.all([
      recommend({ mood: '활발', idempotencyKey: key }),
      recommend({ mood: '활발', idempotencyKey: key }),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    expect(results.every((r) => r.body.id === recommendation.id)).toBe(true);
    expect(
      await ctx.source.query(
        'SELECT * FROM play_recommendations WHERE creation_key=$1',
        [key],
      ),
    ).toHaveLength(1);
    await recommend({ mood: '차분', idempotencyKey: key }).expect(409);
  });
  it('supports explicit available materials, time and space filters without faking empty results', async () => {
    const all = (
      await recommend({
        materials: ['종이컵', '종이', '크레용'],
        mood: '차분',
      }).expect(201)
    ).body;
    expect(all.items).toHaveLength(3);
    expect(all.items[0].id).toBe(catalogSeed[2].id);
    const short = (await recommend({ minutes: 5, materials: [] }).expect(201))
      .body;
    expect(short.items).toHaveLength(1);
    expect(short.items[0].durationMinutes).toBe(5);
    expect((await recommend({ space: '실외' }).expect(201)).body.items).toEqual(
      [],
    );
  });
  it('rejects forged age/user fields, foreign children and cross-family reads', async () => {
    await recommend({ age: 4 }).expect(400);
    await recommend({ userId: outsider.id }).expect(400);
    await recommend({ childId: randomUUID() }).expect(404);
    await recommend({}, outsider).expect(404);
    await auth(
      'get',
      `/families/${family.id}/play-recommendations/${recommendation.id}`,
      outsider,
    ).expect(404);
    await recommend({ minutes: 0 }).expect(400);
    await recommend({ mood: 'unknown' }).expect(400);
    await recommend({ materials: null }).expect(400);
  });
  it('considers every selected age without excluding plays for a family with multiple children', async () => {
    const sibling = (
      await auth('post', `/families/${family.id}/children`)
        .send({
          nickname: 'Sibling',
          birthDate: '2022-03-04',
          idempotencyKey: randomUUID(),
        })
        .expect(201)
    ).body;
    expect(
      (await recommend({ additionalChildIds: [sibling.id] }).expect(201)).body
        .items.length,
    ).toBeGreaterThan(0);
    await recommend({ additionalChildIds: [randomUUID()] }).expect(404);
  });
});
