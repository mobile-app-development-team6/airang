// Creates only synthetic example.test users, then removes them through the account API.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

const base = new URL(process.argv[2]);
assert(
  base.protocol === 'https:' ||
    (base.protocol === 'http:' && base.hostname === '127.0.0.1'),
  'Use HTTPS or a local test container',
);
const users = [];
const checks = [];
const password = randomUUID() + randomUUID();
async function api(method, path, token, body, expected = 200) {
  const form = body instanceof FormData;
  const response = await fetch(new URL(`/api/v1${path}`, base), {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? (form ? body : JSON.stringify(body)) : undefined,
  });
  assert.equal(
    response.status,
    expected,
    `${method} ${path}: unexpected HTTP status`,
  );
  return response;
}
try {
  const health = await (await api('GET', '/health')).json();
  assert.equal(health.status, 'ok');
  checks.push('health');
  for (const name of ['owner', 'outsider']) {
    const session = await (
      await api(
        'POST',
        '/auth/register',
        undefined,
        {
          email: `deploy-${name}-${randomUUID()}@example.test`,
          password,
          displayName: `Deploy check ${name}`,
        },
        201,
      )
    ).json();
    users.push(session);
  }
  checks.push('registration');
  const [owner, outsider] = users;
  const family = await (
    await api(
      'POST',
      '/families',
      owner.accessToken,
      { name: 'Deployment smoke check', idempotencyKey: randomUUID() },
      201,
    )
  ).json();
  checks.push('family');
  const png = await sharp({
    create: { width: 16, height: 16, channels: 3, background: '#8957e5' },
  })
    .withMetadata({
      exif: { IFD0: { Artist: 'synthetic deployment fixture' } },
    })
    .png()
    .toBuffer();
  const creationKey = randomUUID();
  async function upload() {
    const form = new FormData();
    form.set('purpose', 'image');
    form.set('idempotencyKey', creationKey);
    form.set('file', new Blob([png], { type: 'image/png' }), 'synthetic.png');
    return (
      await api(
        'POST',
        `/families/${family.id}/media`,
        owner.accessToken,
        form,
        201,
      )
    ).json();
  }
  const image = await upload();
  assert.equal((await upload()).id, image.id);
  checks.push('persistent-upload-idempotency');
  const response = await api(
    'GET',
    `/media/${image.id}/content`,
    owner.accessToken,
  );
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const metadata = await sharp(
    Buffer.from(await response.arrayBuffer()),
  ).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.exif, undefined);
  checks.push('private-download-sanitization');
  await api(
    'GET',
    `/media/${image.id}/content`,
    outsider.accessToken,
    undefined,
    404,
  );
  await api('GET', `/media/${image.id}/content`, undefined, undefined, 401);
  checks.push('family-isolation');
  await api('DELETE', `/media/${image.id}`, owner.accessToken, undefined, 204);
  await api(
    'GET',
    `/media/${image.id}/content`,
    owner.accessToken,
    undefined,
    404,
  );
  checks.push('media-deletion');
} finally {
  for (const session of users) {
    const result = await (
      await api(
        'DELETE',
        '/users/me',
        session.accessToken,
        { password, confirm: true },
        202,
      )
    ).json();
    assert.equal(
      result.state,
      'completed',
      'Synthetic account cleanup must complete',
    );
  }
  if (users.length) checks.push('synthetic-account-cleanup');
}
console.log(JSON.stringify({ origin: base.origin, passed: checks }));
