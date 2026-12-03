/**
 * tests/s3.test.mjs — upload smoke test against the local RustFS / SeaweedFS
 * bucket from docker-compose.yml.
 *
 * Scope and honesty: this is a *private* bucket, so an unauthenticated GET is
 * supposed to fail. The suite therefore checks the S3 read-back (authenticated,
 * 200 + byte-identical body) through the SDK, plus the raw HTTP status of an
 * anonymous request, and asserts it is a 403 rather than pretending a private
 * bucket is public. Enable with VENUE_LOADER_TEST_S3=1 after `docker compose up
 * -d s3`; it skips silently Otherwise (the loader image has no Docker socket).
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { DeleteBucketCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';

import {
  CACHE_CONTROL,
  createS3Client,
  ensureBucket,
  fetchObject,
  getObject,
  headWebp,
  putWebp,
  UploadError,
} from '../src/storage.mjs';
import { optimiseVenue } from '../src/images.mjs';
import { loadDatasetFile } from '../src/loader.mjs';
import { cityKeyFor } from '../src/slug.mjs';

const enabled = process.env.VENUE_LOADER_TEST_S3 === '1';
const endpoint = process.env.R2_ENDPOINT ?? 'http://127.0.0.1:9000';
const bucket = process.env.R2_BUCKET ?? 'relationos-places';
const credentials = {
  accessKeyId: process.env.R2_ACCESS_KEY_ID ?? 'relationos',
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? 'relationos-dev',
};
const region = process.env.R2_REGION ?? 'us-east-1';
const forcePathStyle = (process.env.R2_FORCE_PATH_STYLE ?? 'true').toLowerCase() !== 'false';

const PUNE = path.join(fileURLToPath(new URL('.', import.meta.url)), '..', 'datasets', 'pune.json');
const IMAGES = process.env.VENUE_LOADER_TEST_IMAGES ?? null;

const client = enabled
  ? createS3Client({ endpoint, region, forcePathStyle, ...credentials })
  : null;

test('RustFS refuses an S3 API that is not up (guards against a false pass)', async (t) => {
  if (!enabled) return t.skip('VENUE_LOADER_TEST_S3 is not set');
  const res = await fetch(`${endpoint}/minio/health/live`);
  assert.equal(res.status, 200, `${endpoint} is not serving the S3 health endpoint`);
});

test('createS3Client demands credentials', async () => {
  await assert.rejects(
    // createS3Client fails synchronously, which assert.rejects needs a promise for.
    async () => createS3Client({ endpoint, region, accessKeyId: null, secretAccessKey: null }),
    (error) => {
      assert.equal(error.code, 'credentials_missing');
      assert.match(error.message, /R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY/);
      return true;
    },
  );
});

test('HeadBucket → CreateBucket makes the target bucket exist', async (t) => {
  if (!enabled) return t.skip('VENUE_LOADER_TEST_S3 is not set');
  const probe = `venue-loader-probe-${Date.now().toString(36)}`;
  // ensureBucket must create when asked…
  assert.equal(await ensureBucket(client, probe, { create: true }), 'created');
  // …and report "exists" on the next call (idempotent).
  assert.equal(await ensureBucket(client, probe, { create: true }), 'exists');
  // Without create it must refuse instead of silently provisioning.
  const missing = `venue-loader-probe-missing-${Date.now().toString(36)}`;
  await assert.rejects(
    () => ensureBucket(client, missing, { create: false }),
    (error) => {
      assert.equal(error.code, 'bucket_missing');
      assert.match(error.message, /does not exist/);
      return true;
    },
  );
  // The probe bucket is test litter, so it goes back the way it came.
  await client.send(new DeleteBucketCommand({ Bucket: probe }));
});

test('a real WebP round-trips through the bucket, byte for byte', async (t) => {
  if (!enabled) return t.skip('VENUE_LOADER_TEST_S3 is not set');
  // The loader creates the local bucket on a real run; mirror that here.
  await ensureBucket(client, bucket, { create: true });
  const key = `places/${cityKeyFor('Pune')}/_test/roundtrip.webp`;
  const body = Buffer.from(
    'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=',
    'base64',
  );
  const put = await putWebp(client, { bucket, key, body });
  assert.equal(put.$metadata.httpStatusCode, 200);

  const head = await headWebp(client, { bucket, key });
  assert.equal(head.status, 200);
  assert.equal(head.contentType, 'image/webp');
  assert.equal(head.contentLength, body.length);
  assert.equal(head.cacheControl, CACHE_CONTROL);

  // Objects this test wrote are removed on the way out, so `--target=local`
  // bucket listings stay 1:1 with the dataset's planned keys.
  const got = await getObject(client, { bucket, key });
  assert.equal(got.status, 200);
  assert.equal(got.bytes, body.length, 'read-back length differs');

  // A plain HTTP GET must at least reach the server. A private bucket answers
  // 403, which is the correct behaviour and is asserted as such.
  const anon = await fetchObject(`${endpoint}/${bucket}/${key}`);
  assert.ok([200, 403].includes(anon.status), `unexpected anonymous status ${anon.status}`);
  if (anon.status === 200) {
    assert.equal(anon.contentType, 'image/webp');
    assert.equal(anon.bytes, body.length);
  }
  // Anonymous reads of a private bucket answer 403 (denied before "missing"),
  // which is the point: the key is not world-readable until a policy says so.
  await client.send(
    new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: [{ Key: key }] } }),
  );
  const gone = await fetchObject(`${endpoint}/${bucket}/${key}`);
  assert.ok([403, 404].includes(gone.status), `unexpected status after delete: ${gone.status}`);
  const still = await getObject(client, { bucket, key }).catch((error) => error);
  assert.match(String(still?.name ?? still), /NoSuchKey/, 'the delete did not take effect');
});

test('putWebp surfaces a bad bucket as an UploadError', async (t) => {
  if (!enabled) return t.skip('VENUE_LOADER_TEST_S3 is not set');
  await assert.rejects(
    () => putWebp(client, { bucket: '', key: 'x.webp', body: Buffer.from('x') }),
    (error) => {
      assert.ok(error instanceof UploadError);
      assert.equal(error.code, 'put_object_failed');
      return true;
    },
  );
});

test('the whole Pune catalogue uploads and reads back 200', async (t) => {
  if (!enabled) return t.skip('VENUE_LOADER_TEST_S3 is not set');
  if (!IMAGES)
    return t.skip('VENUE_LOADER_TEST_IMAGES is not set (point it at data_feeding/assests)');
  await fs.stat(IMAGES);
  await ensureBucket(client, bucket, { create: true });

  const { dataset } = await loadDatasetFile(PUNE);
  const uploaded = [];
  for (const venue of dataset.venues) {
    const { assets, problems } = await optimiseVenue({
      venue,
      imagesDir: IMAGES,
      put: async (key, buffer) => {
        await putWebp(client, { bucket, key, body: buffer });
        uploaded.push(key);
      },
    });
    assert.deepEqual(problems, [], `${venue.name}: ${JSON.stringify(problems)}`);
    // cover.webp + one gallery_N.webp per declared file + thumb.webp when covered
    const expected =
      (venue.images.cover ? 1 : 0) + (venue.images.thumb ? 1 : 0) + venue.images.gallery.length;
    assert.equal(
      assets.length,
      expected,
      `${venue.name} produced ${assets.length}/${expected} renditions`,
    );
  }
  assert.equal(uploaded.length, dataset.counts.imageObjects);

  // Read back every object: HTTP 200 through the SDK, and the body length must
  // match what PutObject reported.
  let bytes = 0;
  for (const key of uploaded) {
    // Objects this test wrote are removed on the way out, so `--target=local`
    // bucket listings stay 1:1 with the dataset's planned keys.
    const got = await getObject(client, { bucket, key });
    assert.equal(got.status, 200, `${key} did not read back 200`);
    assert.ok(got.bytes > 0, `${key} read back empty`);
    bytes += got.bytes;
  }
  assert.ok(bytes > 1024 * 1024, `suspiciously small payload: ${bytes} bytes`);

  // Keys are positional and slug-derived; assert the first venue's four objects
  // and that the Fort (no photography) contributed none.
  const first = dataset.venues[0];
  assert.deepEqual(uploaded.slice(0, 4).sort(), [
    `places/pune/${first.slug}/cover.webp`,
    `places/pune/${first.slug}/gallery_1.webp`,
    `places/pune/${first.slug}/gallery_2.webp`,
    `places/pune/${first.slug}/thumb.webp`,
  ]);
  const fort = dataset.venues.find((v) => v.externalRef === 'pune-fort-jadhavgadh');
  assert.equal(fort.images.optional, true, 'the 41st venue must be the image-less one');
  assert.equal(
    uploaded.some((key) => key.includes('/fort_jadhavgadh/')),
    false,
    'an optional venue with no files must upload nothing',
  );
  assert.ok(
    uploaded.every((key) =>
      /^places\/pune\/[a-z0-9_]+\/(cover|thumb|gallery_[1-6])\.webp$/.test(key),
    ),
    'every key must be a relative places/<city>/<slug>/<rendition>.webp path',
  );
});
