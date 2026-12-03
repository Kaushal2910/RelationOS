#!/usr/bin/env node
/**
 * scripts/test-push-dispatch.mjs — live integration tests for push notifications.
 *
 * Boots two throwaway users against the LOCAL Supabase stack and proves what
 * static migration tests cannot (migration 0026 + the `push-dispatch` Edge
 * Function):
 *
 *   1. `register_push_token` transfers token ownership cleanly on a shared
 *      device (User B registering User A's token reassigns it, never duplicates).
 *   2. `unregister_push_token` deletes only the caller's own token.
 *   3. `get_partner_push_tokens` is service-role only and returns only the OTHER
 *      partner's active tokens (empty once the couple is unpaired).
 *   4. `push-dispatch` returns 401 without the right `X-Internal-Secret`, and
 *      with it sends privacy-first lockscreen payloads to the partner's device
 *      only — using a local mock Expo push endpoint, so nothing leaves the box.
 *
 *   npm run test:db && node scripts/test-push-dispatch.mjs
 *   (needs `supabase start` + `supabase db reset`)
 *
 * SAFETY: refuses to run against anything that is not 127.0.0.1/localhost. It
 * creates and deletes its own users and serves the function with a throwaway
 * env file in the OS temp directory.
 */
import { execSync, spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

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
  console.error(`Refusing to run destructive push tests against ${stack.url}.`);
  console.error('This script only ever targets a local Supabase stack.');
  process.exit(1);
}

const { url, anonKey, serviceKey } = stack;
const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(url, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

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

function noError(label, response) {
  ok(label, !response?.error, response?.error?.message ?? '');
}

function isError(label, response, needle) {
  const message = response?.error?.message ?? '';
  ok(
    label,
    Boolean(response?.error) && message.includes(needle),
    response?.error ? `unexpected error: ${message}` : `expected an error containing "${needle}"`,
  );
}

const rows = (response) => (Array.isArray(response?.data) ? response.data : []);
const firstRow = (response) => {
  const data = response?.data;
  return Array.isArray(data) ? data[0] : data;
};
const tokensOf = (response) => rows(response).map((row) => row.expo_push_token);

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const stamp = Date.now().toString(36);
const password = `Push-${stamp}-check!`;
const users = {};

async function makeUser(tag) {
  const email = `push-${stamp}-${tag}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw new Error(`createUser ${tag}: ${error.message}`);
  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw new Error(`signIn ${tag}: ${signInError.message}`);
  users[tag] = { tag, id: data.user.id, email, client };
  return users[tag];
}

/** Service-role view of the push_tokens table (the client cannot see peers' rows). */
async function tokensFor(token) {
  const { data, error } = await admin.from('push_tokens').select('*').eq('expo_push_token', token);
  if (error) throw new Error(`push_tokens select: ${error.message}`);
  return data ?? [];
}

// ── Mock Expo push endpoint ─────────────────────────────────────────────────
// The function under test POSTs here instead of https://exp.host (EXPO_PUSH_API_URL).
// Bound to 0.0.0.0 and addressed as host.docker.internal: the function runs
// inside the supabase edge-runtime container, not on this host.
const expo = { requests: [], mode: 'ok' };

const mockServer = createServer((request, response) => {
  let raw = '';
  request.on('data', (chunk) => {
    raw += chunk;
  });
  request.on('end', () => {
    let messages = [];
    try {
      messages = JSON.parse(raw);
    } catch {
      messages = [];
    }
    const list = Array.isArray(messages) ? messages : [];
    expo.requests.push({ url: request.url, messages: list });

    const data = list.map((message) =>
      expo.mode === 'device_not_registered'
        ? { status: 'error', details: { error: 'DeviceNotRegistered', expoPushToken: message.to } }
        : { status: 'ok', id: `ticket-${Math.random().toString(36).slice(2)}` },
    );
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ data }));
  });
});

await new Promise((resolve) => mockServer.listen(0, '0.0.0.0', resolve));
const mockPort = mockServer.address().port;
// Docker Desktop (Windows/macOS) resolves the host as host.docker.internal; a
// Linux host needs the docker bridge gateway instead (override with PUSH_MOCK_HOST).
const mockHost = process.env.PUSH_MOCK_HOST ?? 'host.docker.internal';
const expoPushUrl = `http://${mockHost}:${mockPort}/--/api/v2/push/send`;

// ── Edge Function lifecycle ─────────────────────────────────────────────────
const secret = `push-test-secret-${stamp}`;
const envFile = join(tmpdir(), `relationos-push-${stamp}.env`);
await writeFile(
  envFile,
  `PUSH_WEBHOOK_SECRET=${secret}\nEXPO_PUSH_API_URL=${expoPushUrl}\n`,
  'utf8',
);

const functionUrl = `${url}/functions/v1/push-dispatch`;
const isWindows = process.platform === 'win32';
// Spawn the CLI entry through node directly (no shell): `npx`/`.cmd` wrappers need
// shell:true on Windows, which makes Node warn about unescaped args.
const supabaseCli = join(process.cwd(), 'node_modules', 'supabase', 'dist', 'supabase.js');
const serve = spawn(
  process.execPath,
  [supabaseCli, 'functions', 'serve', 'push-dispatch', '--env-file', envFile],
  {
    cwd: process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let serveLog = '';
serve.stdout.on('data', (chunk) => {
  serveLog += chunk.toString();
});
serve.stderr.on('data', (chunk) => {
  serveLog += chunk.toString();
});

async function postFunction(body, secretHeader) {
  const headers = { 'Content-Type': 'application/json' };
  if (secretHeader !== undefined) headers['X-Internal-Secret'] = secretHeader;
  const response = await fetch(functionUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { status: response.status, json };
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * Waits until the freshly served function answers 200 to a valid request, which
 * means this run's env (secret + mock push URL) is live. Waiting for 200 rather
 * than "any response" matters: a previous run's bundle can still be registered
 * in the shared edge-runtime container and would answer 401 to our secret.
 */
async function waitForFunction(timeoutMs = 120_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const probe = await postFunction(
        { event: 'daily_snap', couple_id: ZERO_UUID, actor_user_id: ZERO_UUID },
        secret,
      );
      if (probe.status === 200) return;
    } catch {
      // runtime not listening yet
    }
    await sleep(1500);
  }
  throw new Error(`push-dispatch did not become ready in time. Logs:\n${serveLog}`);
}

async function stopServe() {
  if (isWindows && serve.pid) {
    try {
      execSync(`taskkill /PID ${serve.pid} /T /F`, { stdio: 'ignore' });
    } catch {
      // already gone
    }
  } else {
    serve.kill('SIGTERM');
  }
}

const TOKEN_SHARED = `ExponentPushToken[shared-${stamp}]`;
const TOKEN_A = `ExponentPushToken[a-${stamp}]`;
const TOKEN_B = `ExpoPushToken[b-${stamp}]`;

const PAYLOADS = {
  daily_snap: { title: 'New Daily Snap', body: 'Your partner sent you a snap', route: '/(tabs)' },
  match: {
    title: "It's a Match!",
    body: 'You both liked a new date spot',
    route: '/(tabs)/wishlist',
  },
  calendar_plan: {
    title: 'New Date Plan',
    body: 'Your partner added a plan to your calendar',
    route: '/(tabs)/calendar',
  },
};

let A;
let B;
let coupleId;

try {
  A = await makeUser('a');
  B = await makeUser('b');
  await waitForFunction();

  await step('pairing', async () => {
    const invite = await A.client.rpc('create_invite_code');
    noError('a user mints an invite', invite);
    const redeemed = await B.client.rpc('redeem_invite_code', {
      p_code: firstRow(invite)?.code,
    });
    noError('the partner redeems it', redeemed);
    coupleId = redeemed.data?.couple_id;
    ok('the couple is active', typeof coupleId === 'string', show(coupleId));
  });

  await step('register_push_token: account switch transfers the device token', async () => {
    const aRegistered = await A.client.rpc('register_push_token', {
      p_token: TOKEN_SHARED,
      p_platform: 'ios',
    });
    noError('User A registers a token', aRegistered);

    const afterA = await tokensFor(TOKEN_SHARED);
    eq('the token row belongs to A', afterA.length === 1 ? afterA[0].user_id : null, A.id);
    eq('the token is active', afterA[0]?.is_active, true);

    const bRegistered = await B.client.rpc('register_push_token', {
      p_token: TOKEN_SHARED,
      p_platform: 'android',
    });
    noError('User B registers the SAME token on the shared device', bRegistered);

    const afterB = await tokensFor(TOKEN_SHARED);
    eq(
      'the token MOVED to B instead of duplicating (one row, new owner, new platform)',
      afterB.map((row) => [row.user_id, row.platform]),
      [[B.id, 'android']],
    );

    isError(
      'a malformed token is rejected',
      await A.client.rpc('register_push_token', { p_token: 'not-a-token', p_platform: 'ios' }),
      'invalid_push_token',
    );
    isError(
      'an unknown platform is rejected',
      await A.client.rpc('register_push_token', { p_token: TOKEN_A, p_platform: 'web' }),
      'invalid_platform',
    );

    isError(
      'clients cannot INSERT push_tokens directly (ownership goes through the RPC)',
      await A.client.from('push_tokens').insert({
        user_id: A.id,
        expo_push_token: TOKEN_A,
        platform: 'ios',
      }),
      'row-level security',
    );

    noError(
      'A registers its own token via the RPC',
      await A.client.rpc('register_push_token', { p_token: TOKEN_A, p_platform: 'ios' }),
    );
    eq(
      "a user cannot read another user's token rows",
      rows(await B.client.from('push_tokens').select('id').eq('expo_push_token', TOKEN_A)).length,
      0,
    );

    // Leave one device per user so the partner-recipient assertions below are
    // exact (multiple devices per user are supported, just noisier to assert).
    noError(
      'B releases the transferred shared-device token',
      await B.client.rpc('unregister_push_token', { p_token: TOKEN_SHARED }),
    );
    eq('the transferred row is gone', (await tokensFor(TOKEN_SHARED)).length, 0);
  });

  await step("unregister_push_token: deletes only the caller's own token", async () => {
    noError(
      'the owner unregisters their own token',
      await A.client.rpc('unregister_push_token', { p_token: TOKEN_A }),
    );
    eq('the row is gone', (await tokensFor(TOKEN_A)).length, 0);

    noError(
      'B registers a token of its own',
      await B.client.rpc('register_push_token', { p_token: TOKEN_B, p_platform: 'ios' }),
    );
    noError(
      "A unregisters B's token value (silently scoped to A)",
      await A.client.rpc('unregister_push_token', { p_token: TOKEN_B }),
    );
    eq('B still owns TOKEN_B', (await tokensFor(TOKEN_B))[0]?.user_id, B.id);

    noError(
      'unregistering an unknown token is a harmless no-op',
      await A.client.rpc('unregister_push_token', { p_token: 'ExponentPushToken[missing]' }),
    );

    noError(
      'A re-registers its token for the dispatch tests',
      await A.client.rpc('register_push_token', { p_token: TOKEN_A, p_platform: 'ios' }),
    );
  });

  await step('get_partner_push_tokens: service-role only, partner only', async () => {
    isError(
      'authenticated callers are denied',
      await A.client.rpc('get_partner_push_tokens', {
        p_couple_id: coupleId,
        p_actor_user_id: A.id,
      }),
      'permission denied',
    );
    isError(
      'anon callers are denied',
      await anon.rpc('get_partner_push_tokens', {
        p_couple_id: coupleId,
        p_actor_user_id: A.id,
      }),
      'permission denied',
    );

    const forA = await admin.rpc('get_partner_push_tokens', {
      p_couple_id: coupleId,
      p_actor_user_id: A.id,
    });
    noError('service_role can call it', forA);
    eq("A's recipient list is exactly B's token", tokensOf(forA), [TOKEN_B]);

    const forB = await admin.rpc('get_partner_push_tokens', {
      p_couple_id: coupleId,
      p_actor_user_id: B.id,
    });
    eq("B's recipient list is exactly A's token (never its own)", tokensOf(forB), [TOKEN_A]);

    const { error: deactivateError } = await admin
      .from('push_tokens')
      .update({ is_active: false })
      .eq('expo_push_token', TOKEN_B);
    noError('a token can be deactivated', { error: deactivateError });
    eq(
      'inactive tokens are excluded from the recipient list',
      tokensOf(
        await admin.rpc('get_partner_push_tokens', {
          p_couple_id: coupleId,
          p_actor_user_id: A.id,
        }),
      ),
      [],
    );
    noError(
      'B re-registers (reactivating) its token',
      await B.client.rpc('register_push_token', { p_token: TOKEN_B, p_platform: 'ios' }),
    );
  });

  await step('push-dispatch: internal secret guard', async () => {
    const body = { event: 'daily_snap', couple_id: coupleId, actor_user_id: A.id };
    eq('missing X-Internal-Secret → 401', (await postFunction(body)).status, 401);
    eq('empty X-Internal-Secret → 401', (await postFunction(body, '')).status, 401);
    eq('wrong X-Internal-Secret → 401', (await postFunction(body, 'wrong-secret')).status, 401);
    eq('a valid secret → 200', (await postFunction(body, secret)).status, 200);
    eq(
      'an unknown event → 400',
      (await postFunction({ ...body, event: 'nope' }, secret)).status,
      400,
    );
    eq(
      'a malformed couple id → 400',
      (await postFunction({ ...body, couple_id: 'nope' }, secret)).status,
      400,
    );
  });

  await step('push-dispatch: generic lockscreen payloads, partner recipients only', async () => {
    for (const [event, expected] of Object.entries(PAYLOADS)) {
      expo.requests.length = 0;
      const response = await postFunction(
        {
          event,
          couple_id: coupleId,
          actor_user_id: A.id,
          // Caller-supplied recipients must be ignored: Postgres decides.
          tokens: ['ExponentPushToken[attacker-supplied]'],
        },
        secret,
      );

      eq(`${event}: 200`, response.status, 200);
      eq(`${event}: exactly one recipient (the partner)`, response.json?.recipients, 1);
      eq(`${event}: one message accepted by Expo`, response.json?.sent, 1);

      const sent = expo.requests.at(-1)?.messages ?? [];
      eq(
        `${event}: delivered to B's device only`,
        sent.map((m) => m.to),
        [TOKEN_B],
      );
      eq(
        `${event}: lockscreen copy is generic (no venue, caption or note)`,
        sent.map((m) => [m.title, m.body, m.data]),
        [[expected.title, expected.body, { route: expected.route }]],
      );
      ok(
        `${event}: the payload carries no caller-supplied token`,
        JSON.stringify(sent).includes('attacker-supplied') === false,
      );
    }
  });

  await step('push-dispatch: DeviceNotRegistered deactivates the token', async () => {
    expo.mode = 'device_not_registered';
    expo.requests.length = 0;

    const response = await postFunction(
      { event: 'match', couple_id: coupleId, actor_user_id: A.id },
      secret,
    );
    eq('the send is accepted', response.status, 200);
    eq('Expo reported an error ticket', response.json?.sent, 0);
    eq(
      'the dead token is deactivated at the source',
      (await tokensFor(TOKEN_B))[0]?.is_active,
      false,
    );

    expo.mode = 'ok';
    noError(
      'B re-registers after the app was reinstalled',
      await B.client.rpc('register_push_token', { p_token: TOKEN_B, p_platform: 'ios' }),
    );
  });

  await step('unpaired couple: no recipients anywhere', async () => {
    noError('A unpairs', await A.client.rpc('unpair_me'));

    eq(
      'get_partner_push_tokens returns nothing for an archived couple',
      tokensOf(
        await admin.rpc('get_partner_push_tokens', {
          p_couple_id: coupleId,
          p_actor_user_id: A.id,
        }),
      ),
      [],
    );

    expo.requests.length = 0;
    const response = await postFunction(
      { event: 'calendar_plan', couple_id: coupleId, actor_user_id: A.id },
      secret,
    );
    eq('push-dispatch answers 200', response.status, 200);
    eq('with zero recipients', response.json?.recipients, 0);
    eq('and never calls Expo', expo.requests.length, 0);
  });
} finally {
  await stopServe();
  await new Promise((resolve) => mockServer.close(resolve));
  await rm(envFile, { force: true });
  for (const user of Object.values(users)) {
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) log(`  warn  could not delete ${user.tag}: ${error.message}`);
  }
}

log('');
if (failures.length > 0) {
  log(`${failures.length} of ${checks} checks failed:`);
  for (const failure of failures) log(`  - ${failure}`);
  process.exitCode = 1;
} else {
  log(`All ${checks} push notification checks passed.`);
}
