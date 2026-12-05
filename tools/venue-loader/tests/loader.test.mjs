/**
 * tests/loader.test.mjs — the orchestration order, without any I/O.
 *
 * What this pins down: a dry run really writes nothing, validation runs before
 * uploads, and the plan the dry run prints is the plan the live run executes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { ValidationFailure, run } from '../src/loader.mjs';
import { UploadError } from '../src/storage.mjs';
import {
  makeTempDir,
  venue,
  writeFile,
  writeFakeJpeg,
  writeFixturePng,
  writeFullFixtureJpeg,
} from './helpers.mjs';

const TOOL_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUNE = path.join(TOOL_ROOT, 'datasets', 'pune.json');

const baseConfig = (overrides = {}) => ({
  target: 'local',
  dryRun: true,
  datasetPath: PUNE,
  imagesDir: null,
  skipImages: true,
  skipDb: false,
  endpoint: null,
  bucket: null,
  region: 'us-east-1',
  accessKeyId: null,
  secretAccessKey: null,
  forcePathStyle: true,
  dbUrl: null,
  ...overrides,
});

test('a dry run plans every write and performs none', async () => {
  const lines = [];
  const result = await run(baseConfig(), { log: (line) => lines.push(line) });

  assert.equal(result.mode, 'dry-run');
  assert.equal(result.written, false);
  assert.equal(result.target, 'local');
  assert.equal(result.dataset.city, 'Pune');
  assert.equal(result.dataset.cityKey, 'pune');
  assert.equal(result.dataset.venues, 41);
  assert.equal(result.validation.errors, 0);
  assert.equal(
    result.images.planned,
    158,
    '41 venues × (cover + thumb + 2 gallery), minus 2 dropped files',
  );
  assert.equal(result.images.rendered, 0, 'without --images-dir nothing is rendered');
  assert.equal(result.database.writes, 41);
  assert.equal(
    result.database.conflictTarget,
    'on conflict (external_ref) where external_ref is not null',
  );

  // The printed statement is the statement the live run sends.
  assert.match(result.database.statement, /insert into public\.places/);
  assert.match(result.database.statement, /do update set/);
  assert.match(result.database.statement, /updated_at = now\(\)/);
  assert.doesNotMatch(result.database.statement, /delete from public\.places/);

  for (const sample of result.sample) {
    assert.match(sample.externalRef, /^pune-/);
    assert.equal(typeof sample.cover_url, 'string');
    assert.doesNotMatch(sample.cover_url, /^https?:/, 'keys must stay relative');
    assert.match(sample.cover_url, /^places\/pune\/[a-z0-9_]+\//);
  }
  assert.ok(
    lines.some((l) => l.startsWith('· dataset')),
    'progress lines are reported',
  );
});

test('an invalid dataset fails before any image or network work', async () => {
  const dir = await makeTempDir();
  const file = path.join(dir, 'broken.json');
  await writeFile(
    file,
    JSON.stringify({
      schemaVersion: 1,
      city: 'Test City',
      venues: [
        venue({ name: 'Bad Mood', slug: 'bad_mood', moods: ['vibey'] }),
        venue({ name: 'Bad Cat', slug: 'bad_cat', category: 'coffee' }),
        venue({ name: 'Same Name', slug: 'same_a' }),
        venue({ name: 'Same Name', slug: 'same_b' }),
      ],
    }),
  );

  const error = await run({ ...baseConfig(), datasetPath: file }).catch((e) => e);
  assert.ok(error instanceof ValidationFailure, `expected ValidationFailure, got ${error}`);
  assert.equal(error.kind, 'schema');
  assert.match(error.errors.join('\n'), /Bad Mood[\s\S]*not in mood_tag/);
  assert.match(error.errors.join('\n'), /Bad Cat[\s\S]*not a place_category enum value/);
  assert.match(error.errors.join('\n'), /duplicate "test-city-same-name"/);
  assert.equal(error.errors.length, 3, `expected exactly 3 errors: ${error.errors.join(' | ')}`);
  await fs.rm(dir, { recursive: true, force: true });
});

test('image pre-flight blocks the run before a client is even built', async () => {
  const dir = await makeTempDir();
  const venueDir = path.join(dir, 'corrupt_cover');
  await writeFullFixtureJpeg(path.join(venueDir, 'cover.jpg'));
  await writeFakeJpeg(path.join(venueDir, 'gallery_1.jpg'));
  await writeFixturePng(path.join(venueDir, 'gallery_2.png'));

  const datasetFile = path.join(dir, 'city.json');
  await writeFile(
    datasetFile,
    JSON.stringify({
      schemaVersion: 1,
      city: 'Test City',
      venues: [
        venue({
          name: 'Corrupt Cover',
          slug: 'corrupt_cover',
          images: {
            dir: 'corrupt_cover',
            cover: 'cover.jpg',
            gallery: ['gallery_1.jpg', 'gallery_2.png'],
          },
        }),
      ],
    }),
  );

  // Deliberately no credentials: if the loader reached the upload stage it would
  // fail as UploadError, which is the point of this assertion.
  const error = await run(
    {
      ...baseConfig(),
      datasetPath: datasetFile,
      imagesDir: dir,
      skipImages: false,
      dryRun: true,
    },
    { log: () => {} },
  ).catch((e) => e);

  assert.ok(
    error instanceof ValidationFailure,
    `got ${error?.constructor?.name}: ${error?.message}`,
  );
  assert.equal(error.kind, 'images');
  assert.match(
    error.errors.join('\n'),
    /gallery_1\.jpg/,
    'the message must name the offending file',
  );
  assert.match(error.errors.join('\n'), /not_an_image/);
  assert.ok(!(error instanceof UploadError), 'a corrupt source must never reach the S3 client');
  await fs.rm(dir, { recursive: true, force: true });
});

test('a real file tree renders in dry-run mode and reports the plan sizes', async () => {
  const dir = await makeTempDir();
  for (const name of ['alpha', 'beta']) {
    await writeFullFixtureJpeg(path.join(dir, `${name}_venue`, 'cover.jpg'));
    await writeFixturePng(path.join(dir, `${name}_venue`, 'gallery_1.png'));
  }
  const datasetFile = path.join(dir, 'city.json');
  await writeFile(
    datasetFile,
    JSON.stringify({
      schemaVersion: 1,
      city: 'Test City',
      venues: ['alpha', 'beta'].map((n) =>
        venue({
          name: `Venue ${n}`,
          slug: `${n}_venue`,
          images: { dir: `${n}_venue`, cover: 'cover.jpg', gallery: ['gallery_1.png'] },
        }),
      ),
    }),
  );

  const result = await run(
    { ...baseConfig(), datasetPath: datasetFile, imagesDir: dir, skipImages: false },
    { log: () => {} },
  );
  assert.equal(result.mode, 'dry-run');
  assert.equal(result.images.planned, 6);
  assert.equal(result.images.rendered, 6, 'cover + 1 gallery + thumb, twice');
  assert.ok(result.images.bytes > 0);
  assert.ok(
    result.images.widestFull <= 1080,
    `full rendition too wide: ${result.images.widestFull}`,
  );
  assert.equal(result.images.widestThumb, 400, 'the thumb bucket must be measured, not assumed');
  assert.equal(result.database.writes, 2);
  await fs.rm(dir, { recursive: true, force: true });
});

test('--skip-db keeps a dry run database-free but still counts the statements', async () => {
  const result = await run(baseConfig({ skipDb: true }), { log: () => {} });
  assert.equal(result.database.writes, 0);
  assert.equal(result.written, false);
});
