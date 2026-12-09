import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import sharp from 'sharp';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { assertSchema, assertResponse } from './support/openapi-contract.mjs';
import { seedCatalog } from '../dist/content/catalog-seed.js';
import { importPlaceResearch } from '../dist/content/place-research.js';
import { operationContracts } from '../dist/openapi/operations.js';

describe('Swagger frontend integration contracts', () => {
  let ctx, document, owner, family, child, activity, draft, image;
  const story = '20000000-0000-4000-8000-000000000001';
  const covered = new Set();
  const http = (method, path, authenticated = true) => {
    const url = `/api/v1${path}`;
    const test = request(ctx.http)
      [method](url)
      .expect((res) => {
        assertResponse(document, method, url, res);
        covered.add(
          `${method} ${Object.keys(document.paths).find((p) => new RegExp(`^${p.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(url.split('?')[0]))}`,
        );
      });
    return authenticated
      ? test.set('Authorization', `Bearer ${owner.token}`)
      : test;
  };
  const example = (name) =>
    structuredClone(document.components.schemas[name].example);
  beforeAll(async () => {
    ctx = await createApiContext('openapi', { publicSharing: true });
    document = ctx.swagger;
    await seedCatalog(ctx.source);
    owner = await ctx.user('docsowner');
    await ctx.source.query('INSERT INTO community_admins(user_id) VALUES($1)', [
      owner.id,
    ]);
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('documents every registered operation, request, response, parameter and reference', async () => {
    const served = await request(ctx.http).get('/api/docs-json').expect(200);
    expect(served.body).toEqual(document);
    const operations = Object.values(document.paths).flatMap((p) =>
      Object.entries(p),
    );
    expect(operations).toHaveLength(Object.keys(operationContracts).length);
    expect(new Set(operations.map(([, o]) => o.operationId))).toEqual(
      new Set(Object.keys(operationContracts)),
    );
    for (const [, operation] of operations) {
      expect(operation.summary.length).toBeGreaterThan(1);
      expect(operation.description).toContain('인증:');
      for (const parameter of operation.parameters ?? []) {
        expect(parameter.description.length).toBeGreaterThan(3);
        expect(parameter.schema.type).not.toBe('object');
      }
      for (const [code, response] of Object.entries(operation.responses)) {
        expect(response.description.length).toBeGreaterThan(3);
        if (code === '204') {
          expect(response.content).toBeUndefined();
          continue;
        }
        if (code === '302') {
          expect(response.content).toBeUndefined();
          expect(response.headers.Location.schema.type).toBe('string');
          expect(response.headers['Cache-Control']).toBeDefined();
          continue;
        }
        for (const media of Object.values(response.content)) {
          expect(media.schema).toBeDefined();
          if (media.schema.format === 'binary') continue;
          if (media.example !== undefined)
            assertSchema(
              media.example,
              media.schema,
              document.components.schemas,
            );
          for (const example of Object.values(media.examples ?? {}))
            assertSchema(
              example.value,
              media.schema,
              document.components.schemas,
            );
        }
      }
      for (const [type, media] of Object.entries(
        operation.requestBody?.content ?? {},
      )) {
        if (type === 'multipart/form-data') {
          expect(media.schema.properties.file.format).toBe('binary');
          continue;
        }
        assertSchema(media.example, media.schema, document.components.schemas);
      }
    }
    function references(value) {
      if (!value || typeof value !== 'object') return;
      if (value.$ref)
        expect(
          document.components.schemas[value.$ref.split('/').at(-1)],
        ).toBeDefined();
      for (const item of Object.values(value)) references(item);
    }
    references(document);
    expect(document.components.schemas.RecommendPlayDto.required).not.toContain(
      'mood',
    );
    expect(document.components.schemas.RecommendPlayDto.required).not.toContain(
      'space',
    );
    for (const name of [
      'LoginDto',
      'RegisterDto',
      'GoogleLinkDto',
      'ResetPasswordDto',
      'DeleteAccountDto',
    ]) {
      expect(
        document.components.schemas[name].properties.password,
      ).toMatchObject({
        minLength: 8,
        maxLength: 128,
        writeOnly: true,
      });
    }
  });
  it('provides request examples accepted by the real DTO validators', async () => {
    for (const file of (
      await readdir(new URL('../dist/', import.meta.url), { recursive: true })
    ).filter((p) => p.endsWith('.dto.js'))) {
      const modules = [
        await import(
          new URL(`../dist/${file.replaceAll('\\', '/')}`, import.meta.url)
        ),
      ];
      for (const exported of modules)
        for (const [name, Type] of Object.entries(exported)) {
          const schema = document.components.schemas[name];
          if (!schema?.example || !name.endsWith('Dto')) continue;
          expect({
            name,
            errors: validateSync(plainToInstance(Type, schema.example), {
              whitelist: true,
              forbidNonWhitelisted: true,
            }),
          }).toEqual({ name, errors: [] });
        }
    }
  });
  it('matches profile, family, child, supplies and invitation wire responses', async () => {
    await http('get', '/health', false).expect(200);
    await http('get', '/users/me').expect(200);
    await http('patch', '/users/me')
      .send(example('UpdateProfileDto'))
      .expect(200);
    await http('get', '/users/me/settings').expect(200);
    await http('patch', '/users/me/settings')
      .send(example('UpdateSettingsDto'))
      .expect(200);
    family = (
      await http('post', '/families')
        .send(example('CreateFamilyDto'))
        .expect(201)
    ).body;
    await http('get', '/families').expect(200);
    await http('get', `/families/${family.id}`).expect(200);
    const base = `/families/${family.id}`;
    child = (
      await http('post', `${base}/children`)
        .send(example('CreateChildDto'))
        .expect(201)
    ).body;
    await http('get', `${base}/children`).expect(200);
    await http('get', `${base}/children/${child.id}`).expect(200);
    await http('patch', `${base}/children/${child.id}`)
      .send({ nickname: '별이' })
      .expect(200);
    const supply = (
      await http('post', `${base}/supplies`)
        .send(example('CreateSupplyDto'))
        .expect(201)
    ).body;
    await http('get', `${base}/supplies`).expect(200);
    await http('patch', `${base}/supplies/${supply.id}`)
      .send({ available: true })
      .expect(200);
    const invite = (
      await http('post', `${base}/invites`)
        .send(example('CreateInviteDto'))
        .expect(201)
    ).body;
    await http('delete', `${base}/invites/${invite.id}`).expect(204);
  });
  it('matches recommendation, activity, media binary and aggregate responses', async () => {
    const base = `/families/${family.id}`;
    const rec = (
      await http('post', `${base}/play-recommendations`)
        .send({ ...example('RecommendPlayDto'), childId: child.id })
        .expect(201)
    ).body;
    await http('get', `${base}/play-recommendations/${rec.id}`).expect(200);
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#009900' },
    })
      .png()
      .toBuffer();
    image = (
      await http('post', `${base}/media`)
        .field('purpose', 'image')
        .field('idempotencyKey', randomUUID())
        .attach('file', png, {
          filename: 'sample.png',
          contentType: 'image/png',
        })
        .expect(201)
    ).body;
    await http('get', `/media/${image.id}`).expect(200);
    await http('get', `/media/${image.id}/content`).expect(200);
    activity = (
      await http('post', `${base}/activities`)
        .send({
          ...example('CreateActivityDto'),
          childId: child.id,
          photoMediaIds: [image.id],
          happenedAt: new Date().toISOString(),
        })
        .expect(201)
    ).body;
    await http('get', `${base}/activities`).expect(200);
    await http('get', `${base}/activities/${activity.id}`).expect(200);
    activity = (
      await http('patch', `${base}/activities/${activity.id}`)
        .send({ version: activity.version, memo: '수정 메모' })
        .expect(200)
    ).body;
    await http('get', `${base}/dashboard`).expect(200);
    await http('get', `${base}/weekly-report`).expect(200);
    const stale = await http('patch', `${base}/activities/${activity.id}`)
      .send({ version: 1, memo: '충돌' })
      .expect(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
  });
  it('matches real imported place details including null coordinates and review-required recommendation', async () => {
    await importPlaceResearch(ctx.source);
    const places = (await http('get', '/places?limit=100').expect(200)).body
      .items;
    expect(places.some((p) => p.details.location === null)).toBe(true);
    for (const place of places)
      assertSchema(
        place,
        document.components.schemas.Place,
        document.components.schemas,
      );
    await http('get', `/places/${places[0].id}`).expect(200);
    const result = await http(
      'get',
      `/families/${family.id}/place-recommendations?childId=${child.id}`,
    ).expect(200);
    expect(result.body.emptyReason).toBe(
      'PLACE_RECOMMENDATION_REVIEW_REQUIRED',
    );
    await http('get', '/content/places', false).expect(200);
    await http('get', `/content/places/${places[0].id}`, false).expect(200);
    await http('put', `/users/me/favorites/${places[0].id}`).expect(204);
    await http('get', '/users/me/favorites').expect(200);
    await http('delete', `/users/me/favorites/${places[0].id}`).expect(204);
  });
  it('matches normalized story, initial casting and reading progress responses', async () => {
    await http('get', '/stories').expect(200);
    const detail = (await http('get', `/stories/${story}`).expect(200)).body;
    const base = `/families/${family.id}/stories/${story}`;
    await http('get', `${base}/casting`).expect(200);
    await http('put', `${base}/casting`)
      .send({
        version: 0,
        assignments: detail.roles.map((role) => ({
          roleId: role.roleId,
          memberId: owner.id,
        })),
      })
      .expect(200);
    let session = (
      await http('post', `${base}/reading-sessions`)
        .send({ childId: child.id, idempotencyKey: randomUUID() })
        .expect(201)
    ).body;
    await http('get', `/reading-sessions/${session.id}`).expect(200);
    session = (
      await http('put', `/reading-sessions/${session.id}/progress`)
        .send({
          version: session.version,
          position: detail.sentences.length - 1,
          elapsedSeconds: 60,
          idempotencyKey: randomUUID(),
        })
        .expect(200)
    ).body;
    await http('post', `/reading-sessions/${session.id}/completions`)
      .send(example('ReadingCompletionDto'))
      .expect(200);
    await http('get', `${base}/recordings`).expect(200);
    await http('get', `/families/${family.id}/voices`).expect(200);
    const disabled = await http('post', `/families/${family.id}/voices`)
      .send({ ...example('RegisterVoiceDto'), sampleMediaId: image.id })
      .expect(503);
    expect(disabled.body.code).toBe('AI_DISABLED');
  });
  it('matches sharing, public feed, moderation and report page contracts', async () => {
    await http('get', `/families/${family.id}/review-policy`).expect(200);
    draft = (
      await http('post', `/families/${family.id}/review-drafts`)
        .send({ ...example('ReviewDraftDto'), activityId: activity.id })
        .expect(201)
    ).body;
    await http('get', `/reviews/${draft.id}/preview`).expect(200);
    await http('post', `/reviews/${draft.id}/publish`)
      .send({ version: 1, consent: true })
      .expect(200);
    await http('get', '/public/reviews', false).expect(200);
    await http('get', `/public/reviews/${draft.id}`, false).expect(200);
    await http('get', '/users/me/reviews').expect(200);
    await http('patch', `/reviews/${draft.id}`)
      .send({ ...example('EditReviewDto'), version: 2 })
      .expect(200);
    await http('patch', `/admin/reviews/${draft.id}/moderation`)
      .send({ action: 'hide', version: 3, reason: '검토 필요' })
      .expect(200);
    await http('get', `/admin/reviews/${draft.id}/moderation-events`).expect(
      200,
    );
    await http('get', '/admin/reports').expect(200);
  });
  it('matches standardized validation/auth errors and the deletion receipt after token revocation', async () => {
    await http('get', '/users/me', false).expect(401);
    const invalid = await http('patch', '/users/me')
      .send({ unexpectedField: true })
      .expect(400);
    expect(Array.isArray(invalid.body.message)).toBe(true);
    const deletion = (
      await http('delete', '/users/me')
        .send({ password: 'test-password-only-123', confirm: true })
        .expect(202)
    ).body;
    await http('get', `/account-deletions/${deletion.id}`, false)
      .set('X-Deletion-Receipt', deletion.receipt)
      .expect(200);
    await http('get', '/users/me').expect(401);
    expect(covered.size).toBeGreaterThanOrEqual(55);
  });
});
