import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { SupabaseMediaStorage } from './media.storage.js';

describe('private Supabase storage over HTTP', () => {
  let server: Server, store: SupabaseMediaStorage;
  const objects = new Map<string, Buffer>();
  const requests: {
    method: string;
    path: string;
    authorization: string | undefined;
    key: string | undefined;
  }[] = [];
  let publicBucket = false,
    versioned = false,
    failDelete = false,
    pretendDelete = false;
  beforeAll(async () => {
    server = createServer(async (req, res) => {
      requests.push({
        method: req.method!,
        path: req.url!,
        authorization: req.headers.authorization,
        key: req.headers.apikey as string | undefined,
      });
      const json = (status: number, value: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (req.headers.apikey !== 'server-test-key')
        return json(403, { message: 'Unauthorized' });
      if (req.url === '/storage/v1/bucket/airang-media')
        return json(200, {
          id: 'airang-media',
          public: publicBucket,
          versioning_status: versioned ? 'ENABLED' : 'DISABLED',
        });
      if (req.method === 'DELETE') {
        if (failDelete) return json(503, { message: 'Delete failed' });
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const { prefixes } = JSON.parse(Buffer.concat(chunks).toString()) as {
          prefixes: string[];
        };
        if (!pretendDelete) for (const key of prefixes) objects.delete(key);
        return json(200, []);
      }
      const key = req.url!.split('/').at(-1)!;
      if (req.method === 'POST') {
        if (objects.has(key)) return json(409, { message: 'Already exists' });
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        objects.set(key, Buffer.concat(chunks));
        return json(200, { Key: `airang-media/${key}`, Id: randomUUID() });
      }
      const content = objects.get(key);
      if (!content) return json(404, { message: 'Missing', code: 'NoSuchKey' });
      if (req.url!.includes('/info/'))
        return json(200, { size: content.length });
      res.writeHead(200, { 'content-type': 'image/webp' });
      res.end(content);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('No fixture address');
    store = new SupabaseMediaStorage(
      `http://127.0.0.1:${address.port}`,
      'server-test-key',
      'airang-media',
      true,
    );
  });
  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  it('refuses public/versioned buckets and non-project or insecure production endpoints', async () => {
    await store.verifyPrivate();
    publicBucket = true;
    await expect(store.verifyPrivate()).rejects.toThrow('private');
    publicBucket = false;
    versioned = true;
    await expect(store.verifyPrivate()).rejects.toThrow('unversioned');
    versioned = false;
    for (const url of [
      'http://127.0.0.1:1234',
      'http://example.supabase.co',
      'https://evil.example',
      'https://example.supabase.co/path',
      'https://user:pass@example.supabase.co',
    ])
      expect(
        () => new SupabaseMediaStorage(url, 'server-test-key', 'airang-media'),
      ).toThrow();
  });
  it('uploads without overwriting, downloads through authenticated endpoint and confirms deletion', async () => {
    const key = randomUUID() + '.webp',
      content = Buffer.from('sanitized-image-fixture');
    await store.write(key, content, 'image/webp');
    await expect(
      store.write(key, Buffer.from('changed'), 'image/webp'),
    ).rejects.toThrow();
    expect(await store.size(key)).toBe(content.length);
    expect(await store.read(key)).toEqual(content);
    expect(
      requests.some(
        (r) =>
          r.method === 'GET' &&
          r.path === `/storage/v1/object/airang-media/${key}`,
      ),
    ).toBe(true);
    expect(requests.every((r) => r.key === 'server-test-key')).toBe(true);
    expect(
      requests.some(
        (r) => r.path.includes('/public/') || r.path.includes('/sign/'),
      ),
    ).toBe(false);
    failDelete = true;
    await expect(store.remove(key)).rejects.toThrow();
    failDelete = false;
    pretendDelete = true;
    await expect(store.remove(key)).rejects.toThrow('not confirmed');
    pretendDelete = false;
    await store.remove(key);
    await store.remove(key);
    await expect(store.read(key)).rejects.toThrow();
    await expect(
      store.write('../invalid.webp', content, 'image/webp'),
    ).rejects.toThrow();
  });
});
