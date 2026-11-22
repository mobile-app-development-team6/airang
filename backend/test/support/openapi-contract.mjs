import assert from 'node:assert/strict';
import { isUUID } from 'class-validator';

// Validate documented examples AND real wire payloads without accepting arbitrary objects.
export function assertSchema(value, schema, schemas, path = '$') {
  assert.ok(schema, `${path}: missing schema`);
  if (schema.$ref)
    return assertSchema(
      value,
      schemas[schema.$ref.split('/').at(-1)],
      schemas,
      path,
    );
  if (value === null && schema.nullable) {
    if (schema.enum)
      assert.ok(schema.enum.includes(null), `${path}: null enum`);
    return;
  }
  for (const part of schema.allOf ?? [])
    assertSchema(value, part, schemas, path);
  if (schema.oneOf || schema.anyOf) {
    const matches = (schema.oneOf ?? schema.anyOf).filter((part) => {
      try {
        assertSchema(value, part, schemas, path);
        return true;
      } catch {
        return false;
      }
    });
    assert.ok(
      schema.oneOf ? matches.length === 1 : matches.length > 0,
      `${path}: union mismatch for ${JSON.stringify(value)}`,
    );
  }
  if (schema.enum)
    assert.ok(
      schema.enum.includes(value),
      `${path}: enum ${JSON.stringify(value)}`,
    );
  if (schema.type === 'object') {
    assert.ok(
      value !== null && typeof value === 'object' && !Array.isArray(value),
      `${path}: object required`,
    );
    for (const key of schema.required ?? [])
      assert.ok(key in value, `${path}.${key}: required`);
    for (const [key, item] of Object.entries(value)) {
      const property = schema.properties?.[key];
      if (property) assertSchema(item, property, schemas, `${path}.${key}`);
      else
        assert.notEqual(
          schema.additionalProperties,
          false,
          `${path}.${key}: undocumented field`,
        );
    }
  }
  if (schema.type === 'array') {
    assert.ok(Array.isArray(value), `${path}: array required`);
    if (schema.minItems !== undefined)
      assert.ok(value.length >= schema.minItems, `${path}: minItems`);
    if (schema.maxItems !== undefined)
      assert.ok(value.length <= schema.maxItems, `${path}: maxItems`);
    if (schema.uniqueItems)
      assert.equal(
        new Set(value.map((v) => JSON.stringify(v))).size,
        value.length,
        `${path}: duplicate items`,
      );
    value.forEach((v, i) =>
      assertSchema(v, schema.items, schemas, `${path}[${i}]`),
    );
  }
  if (schema.type === 'string') {
    assert.equal(typeof value, 'string', `${path}: string required`);
    if (schema.minLength !== undefined)
      assert.ok(value.length >= schema.minLength, `${path}: minLength`);
    if (schema.maxLength !== undefined)
      assert.ok(value.length <= schema.maxLength, `${path}: maxLength`);
    if (schema.pattern)
      assert.match(value, new RegExp(schema.pattern), `${path}: pattern`);
    if (schema.format === 'uuid') assert.ok(isUUID(value), `${path}: UUID`);
    if (schema.format === 'date-time')
      assert.ok(Number.isFinite(Date.parse(value)), `${path}: date-time`);
    if (schema.format === 'date')
      assert.match(value, /^\d{4}-\d{2}-\d{2}$/, `${path}: date`);
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    assert.equal(typeof value, 'number', `${path}: number required`);
    assert.ok(Number.isFinite(value), `${path}: finite number`);
    if (schema.type === 'integer')
      assert.ok(Number.isInteger(value), `${path}: integer required`);
    if (schema.minimum !== undefined)
      assert.ok(value >= schema.minimum, `${path}: minimum`);
    if (schema.maximum !== undefined)
      assert.ok(value <= schema.maximum, `${path}: maximum`);
  }
  if (schema.type === 'boolean')
    assert.equal(typeof value, 'boolean', `${path}: boolean required`);
}
export function assertResponse(document, method, path, response) {
  const entry = Object.entries(document.paths).find(([template]) =>
    new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(
      path.split('?')[0],
    ),
  );
  assert.ok(entry, `Undocumented path ${path}`);
  const operation = entry[1][method];
  const contract = operation.responses[response.status];
  assert.ok(
    contract,
    `Undocumented status ${response.status}: ${method} ${path} ${JSON.stringify(response.body)}`,
  );
  if (response.status === 204) {
    assert.equal(response.text, '');
    assert.equal(contract.content, undefined);
    return;
  }
  if (response.status === 302) {
    assert.equal(contract.content, undefined);
    assertSchema(
      response.headers.location,
      contract.headers.Location.schema,
      document.components.schemas,
      'Location',
    );
    assert.equal(response.headers['cache-control'], 'no-store');
    return;
  }
  const media =
    contract.content[response.headers['content-type'].split(';')[0]];
  assert.ok(
    media,
    `Undocumented content-type ${response.headers['content-type']}`,
  );
  if (media.schema.format === 'binary') {
    assert.ok(Buffer.isBuffer(response.body));
    return;
  }
  assertSchema(
    response.body,
    media.schema,
    document.components.schemas,
    `${method} ${path} ${response.status}`,
  );
}
