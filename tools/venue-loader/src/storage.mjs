/**
 * tools/venue-loader/src/storage.mjs
 *
 * Thin S3 layer that works against any S3-compatible endpoint: local RustFS /
 * SeaweedFS from docker-compose.yml, MinIO, or Cloudflare R2 for staging/prod.
 *
 * forcePathStyle defaults to true: RustFS and SeaweedFS only serve path-style
 * URLs unless you configure virtual-host domains, and R2 accepts path-style too.
 */

import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/** sha256 of an empty body — S3 rejects PutObject without a checksum-free path unless we send it. */
const WEBP_CONTENT_TYPE = 'image/webp';

/**
 * Objects live forever under a content-derived key layout (places/<city>/<slug>/…),
 * so a long immutable cache is safe: re-optimising a venue changes the bytes but
 * not the key, and the DB row is updated in the same run.
 */
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

export class UploadError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'UploadError';
    this.code = code;
    this.cause = cause;
  }
}

/**
 * @param {{endpoint?: string | null, region?: string, accessKeyId?: string | null,
 * secretAccessKey?: string | null, forcePathStyle?: boolean}} cfg
 */
export function createS3Client(cfg) {
  const missing = [];
  if (!cfg.accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!cfg.secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (missing.length) {
    throw new UploadError('credentials_missing', `missing S3 credentials: ${missing.join(', ')}`);
  }
  return new S3Client({
    region: cfg.region || 'us-east-1',
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.forcePathStyle !== false,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });
}

/**
 * HeadBucket, creating it when it does not exist.
 * Creation is only ever attempted for `--target=local`: a staging/prod run must
 * not silently provision buckets, and R2 bucket creation is an account-admin call.
 *
 * @returns {Promise<'exists' | 'created'>}
 */
export async function ensureBucket(s3, bucket, { create = false } = {}) {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    return 'exists';
  } catch (err) {
    const code = err?.__type ?? err?.name ?? '';
    const notFound = err?.$metadata?.httpStatusCode === 404 || /NotFound|NoSuchBucket/.test(code);
    const forbidden = err?.$metadata?.httpStatusCode === 403 || /Forbidden|AccessDenied/.test(code);
    if (!notFound && !forbidden) {
      throw new UploadError(
        'bucket_probe_failed',
        `HeadBucket(${bucket}) failed: ${err.message}`,
        err,
      );
    }
    if (forbidden && !notFound) {
      // R2 answers 403 to HeadBucket for tokens scoped to a single bucket; the
      // bucket exists, so treat it as present rather than trying to create it.
      return 'exists';
    }
    if (!create) {
      throw new UploadError(
        'bucket_missing',
        `bucket "${bucket}" does not exist. Create it, or run with --target=local to have the ` +
          'loader create it on the local endpoint.',
      );
    }
    try {
      await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      return 'created';
    } catch (createErr) {
      throw new UploadError(
        'bucket_create_failed',
        `CreateBucket(${bucket}) failed: ${createErr.message}`,
        createErr,
      );
    }
  }
}

/** @returns {Promise<import('@aws-sdk/client-s3').PutObjectCommandOutput>} */
export async function putWebp(s3, { bucket, key, body }) {
  try {
    return await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: WEBP_CONTENT_TYPE,
        CacheControl: CACHE_CONTROL,
      }),
    );
  } catch (err) {
    throw new UploadError('put_object_failed', `PutObject(${key}) failed: ${err.message}`, err);
  }
}

export async function headWebp(s3, { bucket, key }) {
  const res = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  return {
    status: res.$metadata.httpStatusCode ?? 200,
    contentType: res.ContentType,
    contentLength: res.ContentLength,
    cacheControl: res.CacheControl,
  };
}

/**
 * Plain HTTP read-back (no credentials): proves the bucket policy / public
 * mapping serves the object, which is what the app will actually do.
 * @returns {Promise<{status: number, contentType: string | null, bytes: number}>}
 */
export async function fetchObject(url, init = {}) {
  const res = await fetch(url, init);
  const body = new Uint8Array(await res.arrayBuffer());
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    bytes: body.length,
  };
}

export async function getObject(s3, { bucket, key }) {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const bytes = await res.Body.transformToByteArray();
  return {
    status: res.$metadata.httpStatusCode ?? 200,
    contentType: res.ContentType,
    bytes: bytes.length,
  };
}

export { WEBP_CONTENT_TYPE, CACHE_CONTROL };
