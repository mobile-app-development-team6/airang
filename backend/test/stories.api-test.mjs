import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApiContext } from './support/api-context.mjs';
import { seedCatalog, catalogSeed } from '../dist/content/catalog-seed.js';
describe('normalized story text, roles and family casting', () => {
  let ctx, owner, member, outsider, family, story;
  const id = catalogSeed[3].id;
  const auth = (method, path, user = owner) =>
    request(ctx.http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const path = () => `/families/${family.id}/stories/${id}/casting`;
  const assignments = () =>
    story.roles.map((role, index) => ({
      roleId: role.roleId,
      memberId: index % 2 ? member.id : owner.id,
    }));
  beforeAll(async () => {
    ctx = await createApiContext('stories');
    owner = await ctx.user('owner');
    member = await ctx.user('member');
    outsider = await ctx.user('outsider');
    await seedCatalog(ctx.source);
    family = (
      await auth('post', '/families')
        .send({ name: 'Family', idempotencyKey: randomUUID() })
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
  });
  afterAll(async () => {
    await ctx?.close();
  });
  it('loads actual normalized roles and ordered sentences without pretending audio exists', async () => {
    story = (await auth('get', `/stories/${id}`).expect(200)).body;
    expect(story.roles).toHaveLength(3);
    expect(story.sentences).toHaveLength(4);
    expect(story.sentences.map((s) => s.position)).toEqual([0, 1, 2, 3]);
    expect(story.sentences[0].text).toContain('작은 곰');
    expect(story).not.toHaveProperty('audioUrl');
    expect((await auth('get', '/stories').expect(200)).body.items).toHaveLength(
      1,
    );
    const empty = (await auth('get', path()).expect(200)).body;
    expect(empty.version).toBe(0);
    expect(empty.assignments).toEqual([]);
  });
  it('requires every known role exactly once and only existing family members', async () => {
    await auth('put', path())
      .send({ version: 0, assignments: [null] })
      .expect(400);
    await auth('put', path())
      .send({ version: 0, assignments: assignments().slice(1) })
      .expect(400);
    await auth('put', path())
      .send({ version: 0, assignments: [...assignments(), assignments()[0]] })
      .expect(400);
    await auth('put', path())
      .send({
        version: 0,
        assignments: assignments().map((a, index) =>
          index === 0 ? { ...a, memberId: outsider.id } : a,
        ),
      })
      .expect(400);
    await auth('put', path())
      .send({
        version: 0,
        assignments: assignments().map((a, index) =>
          index === 0 ? { ...a, roleId: 'unknown' } : a,
        ),
      })
      .expect(400);
    const saved = (
      await auth('put', path(), member)
        .send({ version: 0, assignments: assignments() })
        .expect(200)
    ).body;
    expect(saved.version).toBe(1);
    expect(saved.assignments).toHaveLength(3);
    expect(
      await ctx.source.query(
        'SELECT * FROM story_casting_assignments WHERE family_id=$1',
        [family.id],
      ),
    ).toHaveLength(3);
  });
  it('blocks foreign families and stale versions while allowing serialized updates', async () => {
    await auth('get', path(), outsider).expect(404);
    await auth('put', path(), outsider)
      .send({ version: 1, assignments: assignments() })
      .expect(404);
    await auth('put', path())
      .send({ version: 0, assignments: assignments() })
      .expect(409);
    const results = await Promise.all([
      auth('put', path()).send({ version: 1, assignments: assignments() }),
      auth('put', path(), member).send({
        version: 1,
        assignments: assignments(),
      }),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect((await auth('get', path()).expect(200)).body.version).toBe(2);
  });
  it('removes cast assignments automatically when a family member is removed', async () => {
    await auth('delete', `/families/${family.id}/members/${member.id}`).expect(
      204,
    );
    const casting = (await auth('get', path()).expect(200)).body;
    expect(casting.assignments.every((a) => a.memberId !== member.id)).toBe(
      true,
    );
    await auth('get', path(), member).expect(404);
    expect(
      await ctx.source.query(
        'SELECT * FROM story_casting_assignments WHERE member_id=$1',
        [member.id],
      ),
    ).toHaveLength(0);
  });
});
