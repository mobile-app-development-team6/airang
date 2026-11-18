import { ConfigService } from '@nestjs/config';
import { StorageClient } from '@supabase/storage-js';
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isAbsolute, join, resolve, sep } from 'node:path';

export abstract class MediaStorage {
  abstract write(
    key: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<void>;
  abstract read(key: string): Promise<Buffer>;
  abstract size(key: string): Promise<number>;
  abstract remove(key: string): Promise<void>;
}

function checkKey(key: string) {
  if (!/^[a-f0-9-]{36}\.(webp|wav)$/.test(key))
    throw new Error('Invalid media key');
}

export class LocalMediaStorage extends MediaStorage {
  private readonly dataRoot: string;
  private readonly root: string;
  constructor(configured = '.data/media') {
    super();
    const backendRoot = fileURLToPath(new URL('../../', import.meta.url));
    this.dataRoot = resolve(backendRoot, '.data');
    if (isAbsolute(configured))
      throw new Error('MEDIA_ROOT must be relative to backend');
    this.root = resolve(backendRoot, configured);
    if (!this.root.startsWith(this.dataRoot + sep))
      throw new Error('MEDIA_ROOT must stay within backend/.data');
  }
  private path(key: string) {
    checkKey(key);
    return join(this.root, key);
  }
  async write(key: string, buffer: Buffer) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    if (!(await realpath(this.root)).startsWith(this.dataRoot + sep))
      throw new Error('Media root escapes backend/.data');
    const target = this.path(key);
    const temporary = target + '.part';
    try {
      await writeFile(temporary, buffer, { flag: 'wx', mode: 0o600 });
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
  async read(key: string) {
    return readFile(this.path(key));
  }
  async size(key: string) {
    const info = await stat(this.path(key));
    if (!info.isFile()) throw new Error('Media is not a file');
    return info.size;
  }
  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
}

export class SupabaseMediaStorage extends MediaStorage {
  private readonly client: StorageClient;
  constructor(
    url: string,
    key: string,
    private readonly bucket: string,
    test = false,
  ) {
    super();
    const endpoint = new URL(url);
    const loopback =
      test &&
      endpoint.protocol === 'http:' &&
      ['127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if (
      (!loopback &&
        (endpoint.protocol !== 'https:' ||
          !/^[a-z0-9-]+\.supabase\.co$/.test(endpoint.hostname))) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.pathname !== '/'
    )
      throw new Error('SUPABASE_URL must be the HTTPS Supabase project origin');
    if (!key || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(bucket))
      throw new Error('Supabase server key and private bucket are required');
    if (!test && !key.startsWith('sb_secret_')) {
      let role: unknown;
      try {
        role = (
          JSON.parse(
            Buffer.from(key.split('.')[1] ?? '', 'base64url').toString(),
          ) as { role?: unknown }
        ).role;
      } catch {
        /* rejected below */
      }
      if (role !== 'service_role')
        throw new Error('Storage requires a server secret or service_role key');
    }
    const headers: Record<string, string> = { apikey: key };
    // Legacy service_role JWTs require Authorization; new secret keys use apikey.
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    this.client = new StorageClient(
      `${endpoint.origin}/storage/v1`,
      headers,
      (input, init) =>
        fetch(input, {
          ...init,
          redirect: 'error',
          signal: init?.signal
            ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)])
            : AbortSignal.timeout(15000),
        }),
    );
  }
  async verifyPrivate() {
    const { data, error } = await this.client.getBucket(this.bucket);
    if (
      error ||
      !data ||
      data.public !== false ||
      (data.versioning_status && data.versioning_status !== 'DISABLED')
    )
      throw new Error(
        'Media bucket must be accessible, private, and unversioned',
      );
  }
  private files(key: string) {
    checkKey(key);
    return this.client.from(this.bucket);
  }
  async write(key: string, buffer: Buffer, contentType: string) {
    const { error } = await this.files(key).upload(key, buffer, {
      contentType,
      cacheControl: '0',
      upsert: false,
    });
    if (error) throw new Error('Media upload failed');
  }
  async read(key: string) {
    const { data, error } = await this.files(key).download(key);
    if (error || !data) throw new Error('Media download failed');
    return Buffer.from(await data.arrayBuffer());
  }
  async size(key: string) {
    const { data, error } = await this.files(key).info(key);
    if (error || !data || !Number.isSafeInteger(data.size) || data.size! < 0)
      throw new Error('Media metadata unavailable');
    return data.size!;
  }
  async remove(key: string) {
    const files = this.files(key);
    const { error } = await files.remove([key]);
    if (error) throw new Error('Media deletion failed');
    // An empty successful delete response can also mean access was denied by RLS.
    const { data: exists } = await files.exists(key);
    if (exists) throw new Error('Media deletion was not confirmed');
  }
}

export async function createMediaStorage(
  config: ConfigService,
): Promise<MediaStorage> {
  const mode = config.get<string>('MEDIA_STORAGE') ?? 'local';
  if (mode === 'local') {
    if (
      config.get('NODE_ENV') === 'production' &&
      config.get('RENDER') === 'true'
    )
      throw new Error('Render requires persistent Supabase media storage');
    return new LocalMediaStorage(config.get<string>('MEDIA_ROOT'));
  }
  if (mode !== 'supabase')
    throw new Error('MEDIA_STORAGE must be local or supabase');
  const storage = new SupabaseMediaStorage(
    config.getOrThrow('SUPABASE_URL'),
    config.getOrThrow('SUPABASE_STORAGE_KEY'),
    config.getOrThrow('SUPABASE_MEDIA_BUCKET'),
    config.get('NODE_ENV') === 'test',
  );
  await storage.verifyPrivate();
  return storage;
}
