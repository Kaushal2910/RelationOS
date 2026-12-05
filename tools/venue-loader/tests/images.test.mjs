/**
 * tests/images.test.mjs — the WebP optimizer, on generated fixtures.
 *
 * Covers the four things that matter for a public catalogue: rendition sizes,
 * EXIF (including GPS) really gone, corrupt/tiny/disguised sources refused, and a
 * bad source aborting the venue before any upload.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';

import { FULL, MIN_DIMENSION, THUMB, optimiseVenue, planVenue } from '../src/images.mjs';
import { validateDataset } from '../src/schema.mjs';
import {
  makeTempDir,
  venue,
  writeFakeJpeg,
  writeFixturePng,
  writeFixtureWebp,
  writeFullFixtureJpeg,
  writeTinyPng,
} from './helpers.mjs';

/** Normalize a synthetic one-city dataset and return its venues, as the CLI would. */
function normalize(venues, city = 'Test City') {
  const { ok, errors, dataset } = validateDataset(
    { schemaVersion: 1, city, venues },
    {
      datasetPath: 'synthetic',
    },
  );
  assert.ok(ok, `synthetic dataset rejected:\n${errors.join('\n')}`);
  return dataset.venues;
}

async function buildFixtureTree() {
  const root = await makeTempDir();
  const dir = path.join(root, 'fixture_venue');
  await fs.mkdir(dir, { recursive: true });
  // 1600x900 JPEG flagged with EXIF Orientation 6, a camera description and GPS.
  await writeFullFixtureJpeg(path.join(dir, 'cover.jpg'));
  await writeFixturePng(path.join(dir, 'gallery_1.png'), { width: 2400, height: 1600 });
  await writeFixtureWebp(path.join(dir, 'gallery_2.webp'), { width: 900, height: 700 });
  return root;
}

const fixtureVenue = () =>
  normalize([
    venue({
      slug: 'fixture_venue',
      name: 'Fixture Venue',
      images: {
        dir: 'fixture_venue',
        cover: 'cover.jpg',
        gallery: ['gallery_1.png', 'gallery_2.webp'],
      },
    }),
  ])[0];

test('the plan is one object per rendition, at the spec sizes', () => {
  const ops = planVenue(fixtureVenue(), '/img');
  assert.deepEqual(
    ops.map((o) => `${o.role}:${o.key}:${o.size.label}`),
    [
      'cover:places/test-city/fixture_venue/cover.webp:full',
      'gallery:places/test-city/fixture_venue/gallery_1.webp:full',
      'gallery:places/test-city/fixture_venue/gallery_2.webp:full',
      'thumb:places/test-city/fixture_venue/thumb.webp:thumb',
    ],
  );
  assert.deepEqual(
    [FULL.maxWidth, FULL.quality, THUMB.maxWidth, THUMB.quality, MIN_DIMENSION],
    [1080, 82, 400, 78, 100],
  );
});

test('JPG/PNG/WebP sources become EXIF-free WebP at 1080 / 400', async () => {
  const root = await buildFixtureTree();
  const uploads = [];
  const { assets, problems } = await optimiseVenue({
    venue: fixtureVenue(),
    imagesDir: root,
    put: async (key, buffer) => {
      uploads.push({ key, buffer });
      return { key };
    },
  });

  assert.deepEqual(
    problems.filter((p) => p.blocking),
    [],
    `unexpected blocking problems: ${JSON.stringify(problems)}`,
  );
  assert.equal(assets.length, 4);
  assert.equal(uploads.length, 4, 'every planned object reached the bucket');

  const byKey = Object.fromEntries(assets.map((a) => [a.key, a]));
  // 1600x900 stored with Orientation 6 → rotate() applies it, so 900x1600 out.
  assert.deepEqual(
    [
      byKey['places/test-city/fixture_venue/cover.webp'].width,
      byKey['places/test-city/fixture_venue/cover.webp'].height,
    ],
    [900, 1600],
  );
  // 2400x1600 PNG → clamped to exactly the 1080 ceiling.
  assert.deepEqual(
    [
      byKey['places/test-city/fixture_venue/gallery_1.webp'].width,
      byKey['places/test-city/fixture_venue/gallery_1.webp'].height,
    ],
    [1080, 720],
  );
  // 900x700 WebP is already under the ceiling: withoutEnlargement leaves it alone.
  assert.deepEqual(
    [
      byKey['places/test-city/fixture_venue/gallery_2.webp'].width,
      byKey['places/test-city/fixture_venue/gallery_2.webp'].height,
    ],
    [900, 700],
  );
  // Thumb is the 400px cover, same aspect ratio.
  assert.deepEqual(
    [
      byKey['places/test-city/fixture_venue/thumb.webp'].width,
      byKey['places/test-city/fixture_venue/thumb.webp'].height,
    ],
    [400, Math.round((400 / 900) * 1600)],
  );
  for (const asset of assets) {
    assert.equal(asset.format, 'webp', `${asset.key} is not WebP`);
    assert.ok(asset.bytes > 0);
    assert.ok(asset.width <= (asset.role === 'thumb' ? THUMB.maxWidth : FULL.maxWidth));
  }

  for (const { buffer } of uploads) {
    const meta = await sharp(buffer).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.exif, undefined, 'an EXIF block survived the pipeline');
    assert.equal(meta.iptc, undefined, 'an IPTC block survived the pipeline');
    assert.equal(meta.gps, undefined, 'a GPS block survived the pipeline');
    assert.equal(meta.orientation, undefined, 'orientation must be applied, then dropped');
    assert.equal(
      /owner-camera-serial|37E6/.test(JSON.stringify(meta)),
      false,
      'source metadata is still reachable',
    );
  }

  await fs.rm(root, { recursive: true, force: true });
});

test('corrupt, tiny, disguised and missing sources are rejected', async () => {
  const root = await makeTempDir();
  const never = async () => assert.fail('a rejected source must never reach the bucket');

  // (a) a text file wearing a .jpg name — the real failure mode in the legacy seed
  const fakeDir = path.join(root, 'fake_venue');
  await fs.mkdir(fakeDir, { recursive: true });
  await writeFakeJpeg(path.join(fakeDir, 'cover.jpg'));
  const fake = await optimiseVenue({
    venue: normalize([
      venue({
        slug: 'fake_venue',
        name: 'Fake',
        images: { dir: 'fake_venue', cover: 'cover.jpg' },
      }),
    ])[0],
    imagesDir: root,
    put: never,
  });
  assert.equal(fake.assets.length, 0);
  assert.equal(fake.problems.length, 1);
  assert.equal(fake.problems[0].reason, 'not_an_image');
  assert.equal(fake.problems[0].blocking, true);

  // (b) a genuine image below the 100px floor
  const tinyDir = path.join(root, 'tiny_venue');
  await fs.mkdir(tinyDir, { recursive: true });
  await writeTinyPng(path.join(tinyDir, 'cover.jpg'));
  const tiny = await optimiseVenue({
    venue: normalize([
      venue({
        slug: 'tiny_venue',
        name: 'Tiny',
        images: { dir: 'tiny_venue', cover: 'cover.jpg' },
      }),
    ])[0],
    imagesDir: root,
    put: never,
  });
  assert.equal(tiny.problems[0].reason, 'too_small');

  // (c) a decodable format the loader does not claim to support
  const gifDir = path.join(root, 'gif_venue');
  await fs.mkdir(gifDir, { recursive: true });
  await sharp({
    create: { width: 600, height: 600, channels: 3, background: { r: 1, g: 2, b: 3 } },
  })
    .gif()
    .toFile(path.join(gifDir, 'cover.jpg'));
  const gif = await optimiseVenue({
    venue: normalize([
      venue({ slug: 'gif_venue', name: 'Gif', images: { dir: 'gif_venue', cover: 'cover.jpg' } }),
    ])[0],
    imagesDir: root,
    put: never,
  });
  assert.equal(
    gif.problems[0].reason,
    'unsupported_format',
    `expected unsupported_format, got ${JSON.stringify(gif.problems)}`,
  );

  // (d) declared file that is simply not on disk
  const missing = await optimiseVenue({
    venue: normalize([
      venue({
        slug: 'absent_venue',
        name: 'Absent',
        images: { dir: 'absent_venue', cover: 'cover.jpg' },
      }),
    ])[0],
    imagesDir: root,
    put: never,
  });
  assert.equal(missing.problems[0].reason, 'missing_file');

  await fs.rm(root, { recursive: true, force: true });
});

test('a bad gallery image aborts the venue before any upload', async () => {
  const root = await makeTempDir();
  const dir = path.join(root, 'mixed_venue');
  await fs.mkdir(dir, { recursive: true });
  await writeFullFixtureJpeg(path.join(dir, 'cover.jpg'));
  await writeFakeJpeg(path.join(dir, 'gallery_1.jpg'));
  await writeFixturePng(path.join(dir, 'gallery_2.png'));

  const uploaded = [];
  const { assets, problems } = await optimiseVenue({
    venue: normalize([
      venue({
        slug: 'mixed_venue',
        name: 'Mixed',
        images: {
          dir: 'mixed_venue',
          cover: 'cover.jpg',
          gallery: ['gallery_1.jpg', 'gallery_2.png'],
        },
      }),
    ])[0],
    imagesDir: root,
    put: async (key, buffer) => {
      uploaded.push(key);
      return { key };
    },
  });

  assert.deepEqual(uploaded, [], 'a partial upload happened for a venue with a bad image');
  assert.equal(assets.length, 0);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].reason, 'not_an_image');

  await fs.rm(root, { recursive: true, force: true });
});

test('an optional images block degrades to a rows-only upsert', async () => {
  const root = await makeTempDir();
  const empty = await optimiseVenue({
    venue: normalize([
      venue({
        slug: 'no_photos',
        name: 'No Photos',
        images: { dir: 'no_photos', optional: true, reason: 'photography pending' },
      }),
    ])[0],
    imagesDir: root,
    put: async () => assert.fail('nothing should be uploaded'),
  });
  assert.equal(empty.assets.length, 0);
  assert.equal(empty.problems.length, 0, 'a venue that declares nothing is not a problem');

  const declared = await optimiseVenue({
    venue: normalize([
      venue({
        slug: 'no_photos',
        name: 'No Photos',
        images: { dir: 'no_photos', cover: 'cover.jpg', optional: true },
      }),
    ])[0],
    imagesDir: root,
    put: async () => assert.fail('nothing should be uploaded'),
  });
  assert.equal(declared.assets.length, 0);
  assert.equal(declared.problems.length, 1);
  assert.equal(declared.problems[0].reason, 'missing_file');
  assert.equal(declared.problems[0].blocking, false, 'optional venues never block a run');

  await fs.rm(root, { recursive: true, force: true });
});

test('a wrong --images-dir reports every file instead of publishing empty cards', async () => {
  const root = await buildFixtureTree();
  const { assets, problems } = await optimiseVenue({
    venue: fixtureVenue(),
    imagesDir: path.join(root, 'not-the-images-dir'),
    put: async () => assert.fail('nothing should be uploaded'),
  });
  assert.equal(assets.length, 0);
  assert.equal(problems.length, 1, 'the first missing file aborts the venue');
  assert.equal(problems[0].reason, 'missing_file');
  await fs.rm(root, { recursive: true, force: true });
});
