/**
 * tools/venue-loader/tests/helpers.mjs — shared fixtures.
 *
 * Everything is generated into a temp directory, so `npm test` needs neither the
 * repo checkout nor a running container. Only the S3 / Postgres suites opt in to
 * external services, and they skip themselves when the service is absent.
 */
import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

export async function makeTempDir(prefix = 'relationos-venue-loader-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function writeFile(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
}

/**
 * A 1600x900 JPEG that carries real metadata: Orientation 6 (so the pipeline has
 * to rotate it), an IFD0 camera string and a GPS IFD. Venue photography must not
 * ship somebody's position to a public bucket.
 */
export async function writeFullFixtureJpeg(file) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await sharp({
    create: { width: 1600, height: 900, channels: 3, background: { r: 190, g: 90, b: 40 } },
  })
    .withExif({
      IFD0: {
        ImageDescription: 'owner-camera-serial-XYZ',
        Make: 'SecretCamera',
        Model: 'XYZ-9000',
        Copyright: 'not-for-public-bucket',
      },
      IFD2: { GPSLatitude: '18*31/60 23/100 N', GPSLongitude: '73*51/60 23/100 E' },
    })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 92 })
    .toFile(file);
  return file;
}

export async function writeFixturePng(file, { width = 2200, height = 1400 } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await sharp({
    create: { width, height, channels: 4, background: { r: 10, g: 200, b: 120, alpha: 1 } },
  })
    .png()
    .toFile(file);
  return file;
}

export async function writeFixtureWebp(file, { width = 800, height = 600 } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await sharp({
    create: { width, height, channels: 3, background: { r: 40, g: 60, b: 220 } },
  })
    .webp({ quality: 90 })
    .toFile(file);
  return file;
}

/** Text bytes with a .jpg name — the legacy scraper's "downloaded a consent page". */
export async function writeFakeJpeg(file) {
  return writeFile(
    file,
    Buffer.from('<!DOCTYPE html><html><head><title>Error 404</title></head><body>x</body></html>'),
  );
}

/** Small but genuine PNG: passes the magic-byte sniff, fails the size floor. */
export async function writeTinyPng(file) {
  return writeFixturePng(file, { width: 40, height: 40 });
}

/**
 * External-service plumbing shared by the Postgres / S3 suites.
 *
 * Both suites skip cleanly when their service is missing, because the loader is
 * meant to be usable offline (`--dry-run`) and CI for this PR has no database.
 * Opt in with VENUE_LOADER_TEST_PG_URL / VENUE_LOADER_TEST_S3=1.
 */
export function docker(args, { timeout = 120_000 } = {}) {
  const res = spawnSync('docker', args, { encoding: 'utf8', timeout });
  return {
    ok: res.status === 0,
    stdout: (res.stdout ?? '').trim(),
    stderr: (res.stderr ?? '').trim(),
  };
}

export function dockerAvailable() {
  return docker(['version', '--format', '{{.Server.Version}}'], { timeout: 20_000 }).ok;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A throwaway Postgres for SQL-semantics tests. The shared local Supabase stack
 * belongs to another workstream, so this never touches it — different image, no
 * `supabase db reset`, and a port (55432) outside the 54320–54327 Supabase range.
 *
 * @returns {Promise<{url: string, owned: boolean, stop: () => void} | null>}
 */
export async function startPostgres({ name = 'relationos-loader-test-pg', port = 55432 } = {}) {
  if (process.env.VENUE_LOADER_TEST_PG_URL) {
    return { url: process.env.VENUE_LOADER_TEST_PG_URL, owned: false, stop: () => {} };
  }
  if (!dockerAvailable()) return null;
  docker(['rm', '-f', name]);
  const run = docker([
    'run',
    '-d',
    '--name',
    name,
    '-p',
    `${port}:5432`,
    '-e',
    'POSTGRES_PASSWORD=postgres',
    '-e',
    'POSTGRES_DB=loader_test',
    'postgres:17-alpine',
  ]);
  if (!run.ok) return null;
  // pg_isready goes green while the entrypoint's temporary init server is still
  // up, and Postgres restarts after that — so require two real queries in a row
  // before handing the URL back, or the first test query races the restart.
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/loader_test`;
  let streak = 0;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const probe = docker([
      'exec',
      name,
      'psql',
      '-U',
      'postgres',
      '-d',
      'loader_test',
      '-tAc',
      'select 1',
    ]);
    streak = probe.stdout === '1' ? streak + 1 : 0;
    if (streak >= 2) {
      return { url, owned: true, stop: () => docker(['rm', '-f', name]) };
    }
    await sleep(500);
  }
  docker(['rm', '-f', name]);
  return null;
}

export async function psqlFile(container, file, database = 'loader_test') {
  // Feed the dump through stdin so the container reads the host file content.
  const sql = await fs.readFile(file, 'utf8');
  const res = await new Promise((resolve) => {
    const child = spawnSync(
      'docker',
      [
        'exec',
        '-i',
        container,
        'psql',
        '-U',
        'postgres',
        '-d',
        database,
        '-v',
        'ON_ERROR_STOP=1',
        '-q',
      ],
      {
        input: sql,
        encoding: 'utf8',
        timeout: 120_000,
      },
    );
    resolve({ ok: child.status === 0, stdout: child.stdout ?? '', stderr: child.stderr ?? '' });
  });
  return res;
}

export async function psqlQuery(container, sql, database = 'loader_test') {
  const child = spawnSync(
    'docker',
    ['exec', container, 'psql', '-U', 'postgres', '-d', database, '-tAc', sql],
    {
      encoding: 'utf8',
      timeout: 120_000,
    },
  );
  if (child.status !== 0) throw new Error(`psql failed: ${child.stderr}`);
  return child.stdout.trim();
}

/** Minimal normalized-venue builder for synthetic datasets (see schema.mjs). */
export const venue = (overrides = {}) => ({
  name: 'Some Venue',
  slug: 'some_venue',
  category: 'cafe',
  description: 'A cafe, for tests.',
  moods: ['chill'],
  tags: ['coffee'],
  ...overrides,
});
