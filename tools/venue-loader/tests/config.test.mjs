/**
 * tests/config.test.mjs — the --target safety rails.
 *
 * These guards are the reason one CLI can talk to local, staging and prod, so
 * they are asserted on error codes and messages, not merely "it threw".
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { TARGETS, checkTargetSafety, checkUrl, resolveConfig } from '../src/config.mjs';

const LOCAL_HOST = { R2_ENDPOINT: 'http://127.0.0.1:9000', R2_BUCKET: 'relationos-places' };
const LOCAL_CONTAINER = { R2_ENDPOINT: 'http://s3:9000', R2_BUCKET: 'relationos-places' };
const REMOTE = {
  R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
  R2_BUCKET: 'relationos-places',
};

/** @returns {Error | null} */
function guard(argv, env = {}) {
  try {
    checkTargetSafety(argv, env);
    return null;
  } catch (error) {
    return error;
  }
}

function config(argv, env = {}) {
  try {
    return { config: resolveConfig(argv, env), error: null };
  } catch (error) {
    return { config: null, error };
  }
}

test('--target is mandatory, with no default', () => {
  const missing = guard(['--city=pune', '--dry-run']);
  assert.equal(missing?.code, 'target_missing');
  assert.match(missing.message, /--target is required and has no default/);
  assert.deepEqual([...TARGETS], ['local', 'staging', 'prod']);

  const unknown = guard(['--city=pune', '--target=production', '--dry-run']);
  assert.equal(unknown?.code, 'target_unknown');
  assert.match(unknown.message, /not one of local \| staging \| prod/);

  assert.equal(guard(['--city=pune', '--target=local', '--dry-run']), null);
});

test('--target=prod is refused without --confirm-prod', () => {
  for (const env of [REMOTE, LOCAL_HOST, {}]) {
    const error = guard(['--city=pune', '--target=prod', '--dry-run'], env);
    assert.equal(error?.code, 'prod_confirmation_required', JSON.stringify(env));
    assert.match(error.message, /requires --confirm-prod as well/);
    assert.match(error.hint, /production project/);
  }
  assert.equal(
    guard(['--city=pune', '--target=prod', '--confirm-prod', '--dry-run'], REMOTE),
    null,
  );
  // The gate is the flag, not the endpoint: a prod run pointing at localhost is
  // still refused, and refused for being localhost.
  assert.equal(
    guard(['--city=pune', '--target=prod', '--confirm-prod', '--dry-run'], LOCAL_HOST)?.code,
    'remote_target_localhost_url',
  );
});

test('--target=prod and --target=staging refuse localhost endpoints', () => {
  const locals = [
    'http://127.0.0.1:9000',
    'http://localhost:9000',
    'http://host.docker.internal:9000',
    'http://[::1]:9000',
    LOCAL_CONTAINER.R2_ENDPOINT,
  ];
  for (const target of ['prod', 'staging']) {
    for (const R2_ENDPOINT of locals) {
      const error = guard(['--city=pune', `--target=${target}`, '--confirm-prod', '--dry-run'], {
        ...REMOTE,
        R2_ENDPOINT,
      });
      assert.equal(error?.code, 'remote_target_localhost_url', `${target} ${R2_ENDPOINT}`);
      assert.match(error.message, /belong to --target=local/);
    }
  }
});

test('--target=local refuses anything that is not this machine', () => {
  const remotes = [
    'https://acct.r2.cloudflarestorage.com',
    'https://akryxhbedgyfvhqtlcgp.supabase.co',
    'http://10.0.1.9:9000',
    'https://s3.us-west-2.amazonaws.com',
    'http://192.168.1.20:9000',
  ];
  for (const R2_ENDPOINT of remotes) {
    const error = guard(['--city=pune', '--target=local', '--dry-run'], { R2_ENDPOINT });
    assert.equal(error?.code, 'local_target_remote_url', R2_ENDPOINT);
    assert.match(error.message, /neither loopback nor a container service name/);
  }
  // loopback, *.localhost and compose service names are all fine
  for (const R2_ENDPOINT of [
    'http://127.0.0.1:9000',
    'http://localhost:9000',
    'http://my.dev.localhost:9000',
    'http://s3:9000',
  ]) {
    assert.equal(guard(['--city=pune', '--target=local', '--dry-run'], { R2_ENDPOINT }), null);
  }
});

test('the database URL obeys the same rules as the bucket endpoint', () => {
  const local = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  const remote = 'postgresql://postgres:secret@db.internal.example.com:5432/postgres';
  assert.equal(
    guard(['--city=pune', '--target=local', '--dry-run'], { SUPABASE_DB_URL: local }),
    null,
  );
  assert.equal(
    guard(['--city=pune', '--target=staging', '--dry-run'], { SUPABASE_DB_URL: local })?.code,
    'remote_target_localhost_url',
  );
  assert.equal(
    guard(['--city=pune', '--target=local', '--dry-run'], { SUPABASE_DB_URL: remote })?.code,
    'local_target_remote_url',
  );
  // --skip-db means no connection string is ever opened, so it is not checked.
  assert.equal(
    guard(['--city=pune', '--target=staging', '--dry-run', '--skip-db'], {
      SUPABASE_DB_URL: local,
    }),
    null,
  );
  // …but prod is never allowed to skip the catalogue half of the job.
  assert.equal(
    guard(['--city=pune', '--target=prod', '--confirm-prod', '--skip-db'], REMOTE)?.code,
    'prod_partial_run',
  );
});

test('checkUrl is reusable for any URL the loader is handed', () => {
  assert.equal(checkUrl('local', 'http://localhost:9000', 'R2_ENDPOINT'), undefined);
  assert.equal(checkUrl('staging', 'http://staging.lab:9000', 'R2_ENDPOINT'), undefined);
  assert.throws(
    () => checkUrl('prod', 'http://acct.r2.cloudflarestorage.com', 'R2_ENDPOINT'),
    (error) => {
      assert.equal(error.code, 'prod_insecure_endpoint');
      assert.match(error.message, /requires R2_ENDPOINT over https/);
      return true;
    },
  );
  assert.throws(
    () => checkUrl('local', 'not a url', 'R2_ENDPOINT'),
    (error) => {
      assert.equal(error.code, 'url_malformed');
      return true;
    },
  );
});

test('dataset selection: --city resolves the shipped file, --dataset wins', () => {
  const byCity = config(['--city=pune', '--target=local', '--dry-run']);
  assert.equal(byCity.error, null);
  const resolved = path.normalize(byCity.config.datasetPath).split(path.sep).join('/');
  assert.ok(resolved.endsWith('tools/venue-loader/datasets/pune.json'), resolved);
  assert.equal(path.basename(resolved), 'pune.json');

  const byPath = config(['--dataset=./datasets/pune.json', '--target=local', '--dry-run']);
  assert.equal(byPath.error, null);
  assert.equal(byPath.config.datasetPath, byCity.config.datasetPath);

  const neither = config(['--target=local', '--dry-run']);
  assert.equal(neither.error?.code, 'dataset_missing');
  assert.equal(
    config(['--city=./../../etc', '--target=local', '--dry-run']).error?.code,
    'city_invalid',
  );
  assert.equal(config(['--city=pune']).error?.code, 'target_missing');
});

test('a write run needs photography and somewhere to put it', () => {
  const dryNoImages = config(['--city=pune', '--target=local', '--dry-run'], LOCAL_HOST);
  assert.equal(dryNoImages.error, null, '--dry-run may omit --images-dir');
  assert.equal(dryNoImages.config.skipImages, true);

  const writeWithImages = config(
    ['--city=pune', '--target=local', '--images-dir=/tmp/x'],
    LOCAL_HOST,
  );
  assert.equal(writeWithImages.error, null);
  assert.equal(writeWithImages.config.skipImages, false);

  const writeNoDir = config(['--city=pune', '--target=local'], LOCAL_HOST);
  assert.equal(writeNoDir.error?.code, 'images_dir_missing');
  assert.match(writeNoDir.error.message, /--dry-run \/ --skip-images/);

  const writeNoEndpoint = config(['--city=pune', '--target=local', '--images-dir=/tmp/x'], {
    R2_BUCKET: 'relationos-places',
  });
  assert.equal(writeNoEndpoint.error?.code, 'upload_target_missing');
  assert.match(writeNoEndpoint.error.hint, /docker compose up -d s3/);

  // --skip-images is a legitimate rows-only run.
  const rowsOnly = config(['--city=pune', '--target=local', '--skip-images'], LOCAL_CONTAINER);
  assert.equal(rowsOnly.error, null);
  assert.equal(rowsOnly.config.skipImages, true);
});

test('unknown flags and switch values are refused before anything else', () => {
  assert.equal(config(['--city=pune', '--target=local', '--force']).error?.code, 'usage');
  assert.equal(config(['--city=pune', '--target=local', '--dry-run=yes']).error?.code, 'usage');
  assert.equal(config(['--city=pune', '--target']).error?.code, 'usage');
  assert.equal(config(['--city=pune', 'pune', '--target=local']).error?.code, 'usage');
});

test('the guards run before any file or network access', async () => {
  const { run } = await import('../src/loader.mjs');
  // Guard first: a non-existent dataset with an unconfirmed prod target still
  // fails on the guard, not on ENOENT.
  const early = config(['--dataset=/nope/missing.json', '--target=prod'], REMOTE);
  assert.equal(early.error?.code, 'prod_confirmation_required');

  // Config resolution itself never touches the disk.
  const late = config(
    ['--dataset=/nope/missing.json', '--target=prod', '--confirm-prod', '--skip-images'],
    REMOTE,
  );
  assert.equal(late.error, null);

  await assert.rejects(
    () => run({ ...late.config, dryRun: true, skipImages: true, skipDb: true }, { log: () => {} }),
    (error) => {
      assert.equal(error.kind, 'schema');
      assert.match(error.errors[0], /missing\.json/);
      return true;
    },
  );
});

test('--adopt-untagged defaults to unique and refuses a made-up mode', () => {
  const base = ['--city=pune', '--target=local', '--dry-run'];
  assert.equal(config(base).config.adoptUntagged, 'unique');
  assert.equal(config([...base, '--adopt-untagged=off']).config.adoptUntagged, 'off');

  for (const mode of ['yes', 'insert', '', 'UNIQUE']) {
    const { error } = config([...base, `--adopt-untagged=${mode}`]);
    assert.ok(error, `--adopt-untagged=${mode} must not be accepted`);
    assert.ok(
      ['adopt_untagged_invalid', 'usage'].includes(error.code),
      `unexpected code ${error.code}`,
    );
    if (error.code === 'adopt_untagged_invalid') {
      assert.match(error.hint, /adopts a single seeded row/);
    }
  }
});
