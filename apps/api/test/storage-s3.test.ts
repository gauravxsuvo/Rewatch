import { randomUUID } from 'node:crypto';
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { S3Storage, createObjectStorage } from '../src/lib/storage-s3';
import {
  LocalDiskStorage,
  fileUrl,
  newStorageKey,
  publicFileBase,
  setPublicFileBase,
} from '../src/lib/storage';

/**
 * Runs against a real S3-compatible server when one is given, e.g. MinIO:
 *   docker run -d -p 9000:9000 -e MINIO_ROOT_USER=minio -e MINIO_ROOT_PASSWORD=minio12345 \
 *     minio/minio server /data
 *   TEST_S3_ENDPOINT=http://localhost:9000 TEST_S3_ACCESS_KEY_ID=minio \
 *     TEST_S3_SECRET_ACCESS_KEY=minio12345 npm test -w @rewatch/api -- storage-s3
 * Without TEST_S3_ENDPOINT only the driver selection is tested.
 */
const endpoint = process.env.TEST_S3_ENDPOINT;
const accessKeyId = process.env.TEST_S3_ACCESS_KEY_ID ?? 'minio';
const secretAccessKey = process.env.TEST_S3_SECRET_ACCESS_KEY ?? 'minio12345';
const bucket = `rewatch-test-${randomUUID().slice(0, 8)}`;

describe('createObjectStorage', () => {
  it('picks the driver the configuration names', () => {
    expect(createObjectStorage({ driver: 'local', dir: '.data/x' })).toBeInstanceOf(
      LocalDiskStorage,
    );
    expect(
      createObjectStorage({
        driver: 's3',
        endpoint: 'http://localhost:9',
        region: 'auto',
        bucket: 'b',
        accessKeyId: 'k',
        secretAccessKey: 's',
        forcePathStyle: true,
        prefix: '',
        publicBaseUrl: null,
      }),
    ).toBeInstanceOf(S3Storage);
  });

  it('refuses keys the server did not make, before any request is sent', async () => {
    const storage = new S3Storage({
      driver: 's3',
      endpoint: 'http://localhost:9',
      region: 'auto',
      bucket: 'b',
      accessKeyId: 'k',
      secretAccessKey: 's',
      forcePathStyle: true,
      prefix: '',
      publicBaseUrl: null,
    });
    await expect(storage.get('../../etc/passwd')).rejects.toThrow(/Invalid storage key/);
    await expect(storage.put('avatars/x.webp', Buffer.from('x'), 'image/webp')).rejects.toThrow(
      /Invalid storage key/,
    );
    await expect(storage.delete('avatars/../x.webp')).rejects.toThrow(/Invalid storage key/);
  });
});

describe('where a stored file is fetched from', () => {
  const s3 = {
    driver: 's3' as const,
    endpoint: 'http://localhost:9',
    region: 'auto',
    bucket: 'b',
    accessKeyId: 'k',
    secretAccessKey: 's',
    forcePathStyle: true,
    prefix: 'public/',
  };
  const key = 'avatars/00000000-0000-4000-8000-000000000000.webp';

  afterEach(() => setPublicFileBase(null));

  it('is a path on the API origin without a CDN', () => {
    expect(fileUrl(key)).toBe(`/v1/files/${key}`);
    expect(fileUrl(null)).toBeNull();
    expect(fileUrl(undefined)).toBeNull();
  });

  it('is a link on the CDN once there is one, and the key alone (not the folder) is in it', () => {
    setPublicFileBase(publicFileBase({ ...s3, publicBaseUrl: 'https://cdn.example.com' }));
    expect(fileUrl(key)).toBe(`https://cdn.example.com/${key}`);
    expect(fileUrl(null)).toBeNull();
  });

  it('only S3 storage can have a CDN', () => {
    expect(publicFileBase({ driver: 'local', dir: '.data/x' })).toBeNull();
    expect(publicFileBase({ ...s3, publicBaseUrl: null })).toBeNull();
  });
});

describe.skipIf(!endpoint)('S3Storage against a real server', () => {
  const config = {
    driver: 's3' as const,
    endpoint: endpoint ?? '',
    region: 'auto',
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: true,
    prefix: '',
    publicBaseUrl: null,
  };

  beforeAll(async () => {
    const client = new S3Client({
      endpoint,
      region: 'auto',
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
  });

  afterAll(() => undefined);

  it('stores, reads back and deletes an object', async () => {
    const storage = new S3Storage(config);
    const key = newStorageKey('avatars');
    const body = Buffer.from('RIFF....WEBPfake-image-bytes');
    await storage.put(key, body, 'image/webp');
    expect((await storage.get(key))?.equals(body)).toBe(true);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
  });

  it('answers null for a key that was never stored, and deleting it is harmless', async () => {
    const storage = new S3Storage(config);
    const key = newStorageKey('banners');
    expect(await storage.get(key)).toBeNull();
    await expect(storage.delete(key)).resolves.toBeUndefined();
  });

  it('keeps one scope out of the other with a prefix', async () => {
    const preview = new S3Storage({ ...config, prefix: 'preview/pr-1/' });
    const production = new S3Storage(config);
    const key = newStorageKey('avatars');
    await preview.put(key, Buffer.from('preview'), 'image/webp');
    expect(await production.get(key)).toBeNull();
    expect((await preview.get(key))?.toString()).toBe('preview');
  });

  it('fails loudly when the server rejects the credentials', async () => {
    const storage = new S3Storage({ ...config, secretAccessKey: 'wrong-secret' });
    await expect(
      storage.put(newStorageKey('avatars'), Buffer.from('x'), 'image/webp'),
    ).rejects.toThrow();
  });
});
