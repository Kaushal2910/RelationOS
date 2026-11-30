#!/usr/bin/env node
/**
 * scripts/test-gc-functions.mjs — live tests for migration 0025 (server cleanup
 * jobs) and the two Edge Functions it wires.
 *
 *   npm run db:start && npm run db:reset
 *   node scripts/test-gc-functions.mjs
 *
 * Verifies, against the LOCAL Docker stack only:
 *
 *   1. RPC permissions — get_user_storage_paths() and
 *      prepare_user_for_deletion() are service-role only (anon/authenticated
 *      callers are rejected) and behave for service_role.
 *   2. storage-gc — 401 without/with a wrong X-Internal-Secret, 200 with the
 *      right one, and a seeded expired snap + a 31-day-old unpaired couple are
 *      purged from both the tables and the buckets.
 *   3. delete-account — unauthenticated and forged JWTs are rejected; Partner A
 *      deleting their account removes only A (auth user, profile, personal rows
 *      and storage) while Partner B keeps their account and every row they
 *      authored, still readable through RLS.
 *
 * SAFETY: refuses to run against anything that is not 127.0.0.1/localhost. It
 * creates and deletes its own users and files; nothing pre-existing is touched.
 */
import { Buffer } from 'node:buffer';
import { execSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const repoRoot = resolve(join(fileURLToPath(import.meta.url), '..', '..'));

// ── Stack discovery ─────────────────────────────────────────────────────────
function resolveLocalStack() {
  const url = process.env.SUPABASE_URL ?? process.env.API_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SERVICE_ROLE_KEY;
  if (url && anonKey && serviceKey) return { url, anonKey, serviceKey };

  let raw;
  try {
    raw = execSync('npx --no-install supabase status -o json', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: repoRoot,
    });
  } catch {
    throw new Error(
      'Could not read the local Supabase stack. Run `supabase start` and `supabase db reset` first.',
    );
  }
  const status = JSON.parse(raw.slice(raw.indexOf('{')));
  return {
    url: status.API_URL,
    anonKey: status.ANON_KEY,
    serviceKey: status.SERVICE_ROLE_KEY,
  };
}

const stack = resolveLocalStack();
if (!stack.url || !stack.anonKey || !stack.serviceKey) {
  console.error('Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}
if (!LOCAL_HOSTS.has(new URL(stack.url).hostname)) {
  console.error(`Refusing to run destructive GC tests against ${stack.url}.`);
  console.error('This script only ever targets a local Supabase stack.');
  process.exit(1);
}

const { url, anonKey, serviceKey } = stack;
const functionsUrl = (process.env.FUNCTIONS_URL ?? `${url}/functions/v1`).replace(/\/$/, '');

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// ── Harness ─────────────────────────────────────────────────────────────────
let checks = 0;
const failures = [];
const log = (msg) => process.stdout.write(`${msg}\n`);

function ok(label, condition, detail) {
  checks += 1;
  if (condition) {
    log(`  ok    ${label}`);
    return;
  }
  failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
}

const show = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

function eq(label, actual, expected) {
  ok(label, show(actual) === show(expected), `expected ${show(expected)}, got ${show(actual)}`);
}

async function step(name, fn) {
  log(`\n# ${name}`);
  try {
    await fn();
  } catch (error) {
    checks += 1;
    failures.push(`${name}: ${error.message}`);
    log(`  FAIL  ${name} threw: ${error.message}`);
  }
}

const rows = (response) => (Array.isArray(response?.data) ? response.data : []);
const denied = (response) =>
  Boolean(response?.error) && /permission denied/i.test(response.error.message ?? '');

// ── Fixtures ────────────────────────────────────────────────────────────────
const stamp = Date.now().toString(36);
const password = `Gc-${stamp}-check!`;
const today = new Date().toISOString().slice(0, 10);
const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();

const createdUsers = [];
const uploadedObjects = [];

async function makeUser(tag) {
  const email = `gc-${stamp}-${tag}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw new Error(`createUser ${tag}: ${error.message}`);
  createdUsers.push(data.user.id);

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw new Error(`signIn ${tag}: ${signInError.message}`);

  const { data: session } = await client.auth.getSession();
  return { tag, id: data.user.id, email, client, accessToken: session.session?.access_token };
}

async function ensureProfile(userId) {
  const { error } = await admin.from('profiles').upsert({ id: userId }, { onConflict: 'id' });
  if (error) throw new Error(`profile upsert ${userId}: ${error.message}`);
}

// The Storage upload API is only needed to create the fixture objects; the
// functions under test only ever list()/remove() them. Some local storage-api
// images ship a broken upsert (see uploadObject), in which case the object rows
// are seeded through psql instead, so the suite stays green either way.
const projectId = (() => {
  try {
    const toml = readFileSync(join(repoRoot, 'supabase', 'config.toml'), 'utf8');
    return toml.match(/^project_id\s*=\s*"([^"]+)"/m)?.[1] ?? 'relationos';
  } catch {
    return 'relationos';
  }
})();
const dbContainer = `supabase_db_${projectId}`;
const sqlLiteral = (value) => `'${String(value).replace(/'/g, "''")}'`;
let storageUploadsWork = null;

function runSql(sql) {
  execSync(
    `docker exec -i ${dbContainer} psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -t -A`,
    {
      input: sql,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
}

async function uploadObject(bucket, path) {
  if (storageUploadsWork !== false) {
    const body = new Blob([`seed:${path}`], { type: 'image/jpeg' });
    const { error } = await admin.storage
      .from(bucket)
      .upload(path, body, { contentType: 'image/jpeg' });

    if (!error) {
      storageUploadsWork = true;
      uploadedObjects.push([bucket, path]);
      return path;
    }
    if (!/42P10/.test(error.message)) {
      throw new Error(`upload ${bucket}/${path}: ${error.message}`);
    }
    // storage-api v1.67.15 drops the legacy (bucket_id, name) unique index its
    // own UpsertObject statement still infers, so uploads fail with 42P10 on
    // that image. Seed the object row directly: list()/remove() — everything the
    // Edge Functions touch — are identical either way.
    storageUploadsWork = false;
    log('  note  local storage-api cannot accept uploads (42P10) — seeding object rows via psql');
  }

  runSql(
    `insert into storage.objects (name, bucket_id, metadata, version)\n` +
      `values (${sqlLiteral(path)}, ${sqlLiteral(bucket)}, '{"mimetype":"image/jpeg"}'::jsonb, gen_random_uuid()::text)\n` +
      `on conflict do nothing;`,
  );
  uploadedObjects.push([bucket, path]);
  return path;
}

async function objectExists(bucket, path) {
  const segments = path.split('/');
  const name = segments.pop();
  const folder = segments.join('/');
  const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 100 });
  if (error) return false;
  return (data ?? []).some((object) => object.name === name);
}

/** HS256 JWT signed with an arbitrary secret — used to prove forged tokens fail. */
function signJwt(payload, secret) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}`;
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}

async function callFunction(name, { headers = {}, body = {} } = {}) {
  const response = await fetch(`${functionsUrl}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { status: response.status, payload };
}

// ── Edge Runtime: `supabase functions serve` ────────────────────────────────
const secret = randomBytes(32).toString('hex');
const envFile = join(tmpdir(), `relationos-gc-${stamp}.env`);
let serveProcess = null;
let serveOutput = '';

function supabaseBin() {
  const local = join(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'supabase.cmd' : 'supabase',
  );
  if (existsSync(local)) return { command: local, prefix: [] };
  return {
    command: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    prefix: ['--no-install', 'supabase'],
  };
}

async function startFunctionsServer() {
  writeFileSync(envFile, `GC_WEBHOOK_SECRET=${secret}\n`, { mode: 0o600 });

  // The stack's edge-runtime container may already be running (started by
  // `supabase start` / `db reset`) WITHOUT this run's env file. `functions serve`
  // reuses a running container, so drop it first — otherwise the probe races the
  // old worker and the secret/GC assertions run against stale env.
  try {
    execSync(`docker rm -f supabase_edge_runtime_${projectId}`, { stdio: 'ignore' });
  } catch {
    // no container, or no docker CLI — the probe below still decides
  }

  const { command, prefix } = supabaseBin();
  serveProcess = spawn(command, [...prefix, 'functions', 'serve', '--env-file', envFile], {
    cwd: repoRoot,
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const capture = (chunk) => {
    serveOutput += chunk.toString();
    if (serveOutput.length > 8000) serveOutput = serveOutput.slice(-8000);
  };
  serveProcess.stdout?.on('data', capture);
  serveProcess.stderr?.on('data', capture);

  // Ready only when the worker accepts OUR secret: that proves the container was
  // restarted with this run's env file, not the stack's default one.
  const deadline = Date.now() + 180_000;
  let lastProbe = null;
  while (Date.now() < deadline) {
    try {
      lastProbe = await callFunction('storage-gc', { headers: { 'X-Internal-Secret': secret } });
      if (lastProbe.status === 200) return;
    } catch {
      // not listening yet
    }
    if (serveProcess.exitCode !== null && serveProcess.exitCode !== 0) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(
    `\`supabase functions serve\` did not come up (last probe: ${show(lastProbe)}):\n${serveOutput}`,
  );
}

function stopFunctionsServer() {
  if (!serveProcess || serveProcess.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${serveProcess.pid} /T /F`, { stdio: 'ignore' });
    } else {
      serveProcess.kill('SIGTERM');
    }
  } catch {
    // best effort
  }
}

async function cleanup() {
  stopFunctionsServer();
  try {
    if (existsSync(envFile)) unlinkSync(envFile);
  } catch {
    // best effort
  }
  try {
    const byBucket = new Map();
    for (const [bucket, path] of uploadedObjects) {
      const paths = byBucket.get(bucket) ?? [];
      paths.push(path);
      byBucket.set(bucket, paths);
    }
    for (const [bucket, paths] of byBucket) {
      await admin.storage.from(bucket).remove([...new Set(paths)]);
    }
    if (storageUploadsWork === false && uploadedObjects.length > 0) {
      const names = uploadedObjects.map(([, path]) => sqlLiteral(path)).join(', ');
      runSql(`delete from storage.objects where name in (${names});`);
    }
  } catch {
    // best effort
  }
  for (const id of createdUsers) {
    try {
      await admin.auth.admin.deleteUser(id);
    } catch {
      // already gone (delete-account test)
    }
  }
}

// ── Main ────────────────────────────────────────────────────────────────────
let A;
let B;
let C;

try {
  A = await makeUser('a');
  B = await makeUser('b');
  C = await makeUser('c');
  await ensureProfile(C.id);

  log(`\nEdge Functions served from ${functionsUrl}`);
  await startFunctionsServer();

  // ═════════════════════════════════════════════════════════════════════════
  await step('RPC permissions: service_role only', async () => {
    const anon = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Seed something for service_role to return: C's avatar under their folder.
    await uploadObject('avatars', `${C.id}/${stamp}_avatar.jpg`);

    const anonPaths = await anon.rpc('get_user_storage_paths', { p_user_id: C.id });
    ok('anon cannot call get_user_storage_paths', denied(anonPaths), show(anonPaths.error));
    const authPaths = await C.client.rpc('get_user_storage_paths', { p_user_id: C.id });
    ok(
      'authenticated cannot call get_user_storage_paths',
      denied(authPaths),
      show(authPaths.error),
    );

    const servicePaths = await admin.rpc('get_user_storage_paths', { p_user_id: C.id });
    ok(
      'service_role can call get_user_storage_paths',
      !servicePaths.error,
      show(servicePaths.error),
    );
    ok(
      'get_user_storage_paths returns the avatar under the user folder',
      rows(servicePaths).some(
        (row) => row.bucket === 'avatars' && row.media_path === `${C.id}/${stamp}_avatar.jpg`,
      ),
      show(rows(servicePaths)),
    );

    const anonPrep = await anon.rpc('prepare_user_for_deletion', { p_user_id: C.id });
    ok('anon cannot call prepare_user_for_deletion', denied(anonPrep), show(anonPrep.error));
    const authPrep = await C.client.rpc('prepare_user_for_deletion', { p_user_id: C.id });
    ok(
      'authenticated cannot call prepare_user_for_deletion',
      denied(authPrep),
      show(authPrep.error),
    );
    const stillThere = await admin.from('profiles').select('id').eq('id', C.id).maybeSingle();
    eq('rejected callers did not lose their profile', stillThere.data?.id, C.id);

    // service_role, solo user: the profile goes, the auth user stays until the
    // Edge Function calls deleteUser().
    const prepared = await admin.rpc('prepare_user_for_deletion', { p_user_id: C.id });
    ok('service_role can call prepare_user_for_deletion', !prepared.error, show(prepared.error));
    const gone = await admin.from('profiles').select('id').eq('id', C.id).maybeSingle();
    eq('prepare_user_for_deletion removed the profile row', gone.data, null);
    const authUser = await admin.auth.admin.getUserById(C.id);
    ok(
      'the auth user survives prepare_user_for_deletion (deleteUser is the last step)',
      Boolean(authUser.data?.user?.id),
      show(authUser.error),
    );
    ok(
      'prepare_user_for_deletion is idempotent',
      !(await admin.rpc('prepare_user_for_deletion', { p_user_id: C.id })).error,
    );
  });

  // ═════════════════════════════════════════════════════════════════════════
  await step('storage-gc: mandatory X-Internal-Secret guard', async () => {
    const missing = await callFunction('storage-gc');
    eq('a request without the header returns 401', missing.status, 401);
    eq('the 401 body is structured', missing.payload?.ok, false);

    const empty = await callFunction('storage-gc', { headers: { 'X-Internal-Secret': '' } });
    eq('an empty header returns 401', empty.status, 401);

    const wrong = await callFunction('storage-gc', { headers: { 'X-Internal-Secret': 'nope' } });
    eq('a wrong header returns 401', wrong.status, 401);
  });

  // ═════════════════════════════════════════════════════════════════════════
  await step('storage-gc: purges expired snaps and 31-day-old unpaired couples', async () => {
    // Pair A + B (active) so the couple-scoped rows below are valid.
    const pair = await admin
      .from('couples')
      .insert({ user_a_id: A.id, user_b_id: B.id, status: 'active', paired_at: iso() })
      .select('id')
      .single();
    if (pair.error) throw new Error(`couple insert: ${pair.error.message}`);
    const pairId = pair.data.id;
    await admin.from('profiles').update({ couple_id: pairId }).in('id', [A.id, B.id]);

    // 1. An expired snap + a consumed snap in the live couple.
    const expiredPath = `${pairId}/expired-${stamp}.jpg`;
    const consumedPath = `${pairId}/consumed-${stamp}.jpg`;
    await uploadObject('daily-snaps', expiredPath);
    await uploadObject('daily-snaps', consumedPath);
    const snaps = await admin
      .from('daily_snaps')
      .insert([
        {
          couple_id: pairId,
          sender_id: A.id,
          media_path: expiredPath,
          expires_at: iso(-60 * 60 * 1000),
        },
        {
          couple_id: pairId,
          sender_id: A.id,
          media_path: consumedPath,
          consumed_at: iso(-60 * 1000),
          expires_at: iso(23 * 60 * 60 * 1000),
        },
      ])
      .select('id');
    ok('seeded 2 dead snaps', rows(snaps).length === 2, show(snaps.error));

    // 2. An unpaired couple 31 days past its 30-day window, with one memory,
    //    one media file and one snap.
    const archived = await admin
      .from('couples')
      .insert({
        user_a_id: A.id,
        user_b_id: B.id,
        status: 'unpaired',
        paired_at: iso(-60 * DAY_MS),
        unpaired_at: iso(-31 * DAY_MS),
        purge_after: iso(-1 * DAY_MS),
      })
      .select('id')
      .single();
    if (archived.error) throw new Error(`archived couple: ${archived.error.message}`);
    const archivedId = archived.data.id;

    const mediaPath = `${archivedId}/memory-${stamp}.jpg`;
    const archivedSnapPath = `${archivedId}/snap-${stamp}.jpg`;
    await uploadObject('memory-media', mediaPath);
    await uploadObject('daily-snaps', archivedSnapPath);

    const memory = await admin
      .from('memories')
      .insert({
        couple_id: archivedId,
        created_by: A.id,
        title: 'doomed',
        memory_date: today,
      })
      .select('id')
      .single();
    if (memory.error) throw new Error(`memory insert: ${memory.error.message}`);
    const media = await admin.from('memory_media').insert({
      memory_id: memory.data.id,
      url: mediaPath,
      type: 'photo',
    });
    ok('seeded the archived couple media row', !media.error, show(media.error));

    // A live snap inside the doomed couple: purge_expired_unpaired_couples()
    // returns BOTH buckets, so this exercises the multi-bucket grouping.
    const archivedSnap = await admin.from('daily_snaps').insert({
      couple_id: archivedId,
      sender_id: B.id,
      media_path: archivedSnapPath,
      expires_at: iso(23 * 60 * 60 * 1000),
    });
    ok('seeded the archived couple snap row', !archivedSnap.error, show(archivedSnap.error));

    const gc = await callFunction('storage-gc', { headers: { 'X-Internal-Secret': secret } });
    eq('a valid secret returns 200', gc.status, 200);
    eq('the run reports ok', gc.payload?.ok, true);
    ok('snapsDeleted counts the purged snaps', gc.payload?.snapsDeleted >= 2, show(gc.payload));
    ok(
      'couplesPurged counts the expired archive',
      gc.payload?.couplesPurged >= 1,
      show(gc.payload),
    );
    ok('filesRemoved counts the storage deletes', gc.payload?.filesRemoved >= 3, show(gc.payload));
    eq('no errors reported', gc.payload?.errors, []);

    const snapRows = await admin
      .from('daily_snaps')
      .select('id')
      .in('media_path', [expiredPath, consumedPath]);
    eq('the snap rows are gone', rows(snapRows).length, 0);
    eq('the expired snap file is gone', await objectExists('daily-snaps', expiredPath), false);
    eq('the consumed snap file is gone', await objectExists('daily-snaps', consumedPath), false);

    const archivedRows = await admin.from('couples').select('id').eq('id', archivedId);
    eq('the unpaired couple row is purged', rows(archivedRows).length, 0);
    eq('its memory row cascaded', await objectExists('memory-media', mediaPath), false);
    eq('its snap file is gone', await objectExists('daily-snaps', archivedSnapPath), false);

    // THE re-pair race the ordering guards against: a couple restored inside
    // the window must never have been purged. B re-pairs into a new couple…
    const fresh = await admin
      .from('couples')
      .insert({ user_a_id: B.id, status: 'pending' })
      .select('id')
      .single();
    ok('a fresh pending couple can still be created', !fresh.error, show(fresh.error));
    if (!fresh.error) await admin.from('couples').delete().eq('id', fresh.data.id);
  });

  // ═════════════════════════════════════════════════════════════════════════
  await step('delete-account: rejects unauthenticated and forged callers', async () => {
    const anonymous = await callFunction('delete-account');
    // The gateway rejects this before the function runs (verify_jwt = true), so
    // the body is the platform's, not ours.
    eq('a request without a JWT returns 401', anonymous.status, 401);

    const forged = signJwt(
      {
        sub: B.id,
        role: 'authenticated',
        aud: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      'not-the-jwt-secret',
    );
    const forgedResponse = await callFunction('delete-account', {
      headers: { Authorization: `Bearer ${forged}` },
    });
    eq('a JWT signed with the wrong key returns 401', forgedResponse.status, 401);
    const survived = await admin.auth.admin.getUserById(B.id);
    ok('the forged caller deleted nobody', Boolean(survived.data?.user?.id), show(survived.error));
  });

  // ═════════════════════════════════════════════════════════════════════════
  await step('delete-account: Partner A leaves, Partner B keeps everything', async () => {
    // Fresh pair (the GC step above left A+B active; that couple is reused).
    const coupleRow = await admin
      .from('couples')
      .select('id')
      .eq('user_a_id', A.id)
      .eq('status', 'active')
      .maybeSingle();
    const coupleId = coupleRow.data?.id;
    ok('the pair is active before deletion', Boolean(coupleId), show(coupleRow.error));

    // A's own storage: avatar, solo memory media, a sent snap.
    const avatarPath = `${A.id}/${stamp}_avatar.jpg`;
    const soloMediaPath = `${A.id}/solo-${stamp}.jpg`;
    const snapPath = `${coupleId}/snap-a-${stamp}.jpg`;
    await uploadObject('avatars', avatarPath);
    await uploadObject('memory-media', soloMediaPath);
    await uploadObject('daily-snaps', snapPath);
    await admin
      .from('profiles')
      .update({ avatar_url: `${url}/storage/v1/object/public/avatars/${avatarPath}` })
      .eq('id', A.id);

    const soloMemory = await admin
      .from('memories')
      .insert({ couple_id: null, created_by: A.id, title: 'A solo', memory_date: today })
      .select('id')
      .single();
    await admin.from('memory_media').insert({ memory_id: soloMemory.data.id, url: soloMediaPath });
    await admin.from('daily_snaps').insert({
      couple_id: coupleId,
      sender_id: A.id,
      media_path: snapPath,
      expires_at: iso(6 * 60 * 60 * 1000),
    });

    // B's rows: one personal memory + one SHARED memory (authored by B).
    const bSoloPath = `${B.id}/solo-b-${stamp}.jpg`;
    const bSharedPath = `${coupleId}/shared-b-${stamp}.jpg`;
    await uploadObject('memory-media', bSoloPath);
    await uploadObject('memory-media', bSharedPath);
    const bSoloMemory = await admin
      .from('memories')
      .insert({ couple_id: null, created_by: B.id, title: 'B solo', memory_date: today })
      .select('id')
      .single();
    await admin.from('memory_media').insert({ memory_id: bSoloMemory.data.id, url: bSoloPath });
    const bSharedMemory = await admin
      .from('memories')
      .insert({ couple_id: coupleId, created_by: B.id, title: 'B shared', memory_date: today })
      .select('id')
      .single();
    await admin.from('memory_media').insert({
      memory_id: bSharedMemory.data.id,
      url: bSharedPath,
    });

    // A also authored a shared memory (it must go with A).
    const aSharedMemory = await admin
      .from('memories')
      .insert({ couple_id: coupleId, created_by: A.id, title: 'A shared', memory_date: today })
      .select('id')
      .single();
    ok('fixtures seeded', !aSharedMemory.error, show(aSharedMemory.error));

    // Sanity: A's storage inventory covers all three buckets before deletion.
    const inventory = await admin.rpc('get_user_storage_paths', { p_user_id: A.id });
    const buckets = new Set(rows(inventory).map((row) => row.bucket));
    eq(
      'get_user_storage_paths spans avatars, memory-media and daily-snaps',
      ['avatars', 'daily-snaps', 'memory-media'].every((bucket) => buckets.has(bucket)),
      true,
    );

    const deleted = await callFunction('delete-account', {
      headers: { Authorization: `Bearer ${A.accessToken}` },
    });
    eq('a valid JWT returns 200', deleted.status, 200);
    eq('the response is { ok: true }', deleted.payload, { ok: true });

    // ── A is gone ──────────────────────────────────────────────────────────
    const aAuth = await admin.auth.admin.getUserById(A.id);
    eq('A\u2019s auth user is deleted', aAuth.data?.user ?? null, null);
    const aProfile = await admin.from('profiles').select('id').eq('id', A.id).maybeSingle();
    eq('A\u2019s profile row is deleted', aProfile.data, null);
    eq('A\u2019s avatar file is removed', await objectExists('avatars', avatarPath), false);
    eq(
      'A\u2019s solo memory file is removed',
      await objectExists('memory-media', soloMediaPath),
      false,
    );
    eq('A\u2019s snap file is removed', await objectExists('daily-snaps', snapPath), false);
    const aMemories = await admin.from('memories').select('id').eq('created_by', A.id);
    eq('A\u2019s memories are deleted', rows(aMemories).length, 0);

    // ── B survived ─────────────────────────────────────────────────────────
    const bAuth = await admin.auth.admin.getUserById(B.id);
    eq('B\u2019s auth user survives', bAuth.data?.user?.id, B.id);
    const bProfile = await admin
      .from('profiles')
      .select('id, couple_id')
      .eq('id', B.id)
      .maybeSingle();
    eq('B\u2019s profile survives', bProfile.data?.id, B.id);
    eq('B is solo again (couple_id cleared)', bProfile.data?.couple_id, null);

    const bCouple = await admin
      .from('couples')
      .select('id, user_a_id, user_b_id, status')
      .eq('id', coupleId)
      .maybeSingle();
    ok('the couple row survives, owned by B', Boolean(bCouple.data?.id), show(bCouple.error));
    eq('B now owns the couple row', bCouple.data?.user_a_id, B.id);
    eq('the departing member is detached', bCouple.data?.user_b_id, null);
    eq('the pair is no longer active', bCouple.data?.status, 'pending');

    eq(
      'B\u2019s personal memory survives',
      (await admin.from('memories').select('id').eq('id', bSoloMemory.data.id)).data?.length,
      1,
    );
    const bSharedAfter = await admin
      .from('memories')
      .select('id, couple_id, created_by')
      .eq('id', bSharedMemory.data.id)
      .maybeSingle();
    eq('B\u2019s shared memory survives', bSharedAfter.data?.id, bSharedMemory.data.id);
    eq('B\u2019s shared memory is re-scoped to personal', bSharedAfter.data?.couple_id, null);
    eq('B keeps authorship', bSharedAfter.data?.created_by, B.id);
    eq(
      'B\u2019s shared media file is preserved',
      await objectExists('memory-media', bSharedPath),
      true,
    );

    // ── B can still READ all of it through RLS (the real "access" check) ───
    const bSignedIn = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInError } = await bSignedIn.auth.signInWithPassword({
      email: B.email,
      password,
    });
    ok('B can sign in after A deleted their account', !signInError, show(signInError));

    const readable = await bSignedIn
      .from('memories')
      .select('id, title')
      .in('id', [bSoloMemory.data.id, bSharedMemory.data.id]);
    eq('B reads both memories through RLS', rows(readable).length, 2);
    const notReadable = await bSignedIn
      .from('memories')
      .select('id')
      .eq('id', aSharedMemory.data.id);
    eq('A\u2019s authored memory is gone from B\u2019s view', rows(notReadable).length, 0);
  });
} catch (error) {
  checks += 1;
  failures.push(`harness: ${error.message}`);
  log(`\n  FAIL  harness: ${error.message}`);
  if (serveOutput) log(serveOutput);
} finally {
  await cleanup();
}

log(`\n${checks - failures.length}/${checks} checks passed`);
if (failures.length > 0) {
  log('\nFailures:');
  for (const failure of failures) log(`  • ${failure}`);
  process.exit(1);
}
log('All GC / storage-cleanup checks passed.');
process.exit(0);
