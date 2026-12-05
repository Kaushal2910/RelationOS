#!/usr/bin/env node
/**
 * scripts/test-moderation-rls.mjs — live tests for migration 0027
 * (UGC reporting + blocking), PR 3.2.
 *
 * Boots throwaway users against the LOCAL Supabase stack and proves what static
 * migration review cannot:
 *   • content_reports RLS — you file and read only your own reports, partners
 *     and anon see nothing, reports are immutable, only the service role
 *     triages;
 *   • user_blocks RLS — directional, owner-scoped, no self-block;
 *   • block_partner_and_unpair() — block + optional report + unpair in one call,
 *     30-day retention intact, validation before any write;
 *   • redeem_invite_code() v3 — a block in EITHER direction vetoes re-pairing,
 *     and unblocking restores the ability to pair.
 *
 *   node scripts/test-moderation-rls.mjs
 *   (needs `npm run db:start` + `npm run db:reset`, or `supabase start`)
 *
 * SAFETY: refuses to run against anything that is not 127.0.0.1/localhost. It
 * creates and deletes its own users; it never touches an existing account.
 */
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { LOCAL_STACK } from './local-stack.mjs';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function resolveLocalStack() {
  const url = process.env.SUPABASE_URL ?? process.env.API_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SERVICE_ROLE_KEY;
  if (url && anonKey && serviceKey) return { url, anonKey, serviceKey };

  let status = null;
  try {
    const raw = execSync('npx --no-install supabase status -o json', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    status = JSON.parse(raw.slice(raw.indexOf('{')));
  } catch {
    status = null;
  }

  // The stack can also come from docker compose (npm run db:start), which the CLI
  // does not fully report; fall back to the fixed local endpoints.
  if (!status?.API_URL) {
    return {
      url: LOCAL_STACK.apiUrl,
      anonKey: LOCAL_STACK.anonKey,
      serviceKey: LOCAL_STACK.serviceRoleKey,
    };
  }

  return {
    url: status.API_URL,
    anonKey: status.ANON_KEY ?? status.PUBLISHABLE_KEY,
    serviceKey: status.SERVICE_ROLE_KEY ?? status.SECRET_KEY,
  };
}

const stack = resolveLocalStack();
if (!stack.url || !stack.anonKey || !stack.serviceKey) {
  console.error('Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}
if (!LOCAL_HOSTS.has(new URL(stack.url).hostname)) {
  console.error(`Refusing to run destructive moderation tests against ${stack.url}.`);
  console.error('This script only ever targets a local Supabase stack.');
  process.exit(1);
}

const { url, anonKey, serviceKey } = stack;
const admin = createClient(url, serviceKey, {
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

/** Postgres error code for RLS violations is 42501, for CHECK constraints 23514. */
function failedWith(label, response, { code, needle }) {
  const err = response?.error;
  const matched =
    Boolean(err) && (code ? err.code === code : true) && (!needle || err.message.includes(needle));
  ok(
    label,
    matched,
    err ? `got ${err.code}: ${err.message}` : `expected an error${code ? ` (${code})` : ''}`,
  );
}

const rows = (response) => (Array.isArray(response?.data) ? response.data : []);
const firstRow = (response) => {
  const data = response?.data;
  return Array.isArray(data) ? data[0] : data;
};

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

const stamp = Date.now().toString(36);
const password = `Mod-${stamp}-check!`;
const someUuid = () => crypto.randomUUID();
const users = {};

async function makeUser(tag) {
  const email = `mod-${stamp}-${tag}@example.test`;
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

let A;
let B;
let C;
let coupleId = null;
const placeId = someUuid();

try {
  A = await makeUser('a');
  B = await makeUser('b');
  C = await makeUser('c');

  await step('content_reports: filing and reading are reporter-scoped', async () => {
    const filed = await A.client
      .from('content_reports')
      .insert({
        target_type: 'place',
        target_id: placeId,
        reason: 'inaccurate',
        details: '  permanently closed since March  ',
      })
      .select()
      .single();
    noError('a signed-in user can file a report', filed);
    eq('reporter_id defaults to auth.uid()', filed.data?.reporter_id, A.id);
    eq('status starts as open', filed.data?.status, 'open');
    eq(
      'details are stored as sent (server does not trim)',
      filed.data?.details,
      '  permanently closed since March  ',
    );

    const mine = await A.client.from('content_reports').select('id').eq('reporter_id', A.id);
    eq('the reporter reads their own report', rows(mine).length, 1);

    const other = await B.client.from('content_reports').select('id');
    eq('another user (even the partner) reads none of it', rows(other).length, 0);

    const anonClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const anonRead = await anonClient.from('content_reports').select('id');
    failedWith('anon has no access at all', anonRead, { code: '42501' });

    const queue = await admin.from('content_reports').select('id').eq('reporter_id', A.id);
    eq('the service role (moderation queue) sees every report', rows(queue).length, 1);
  });

  await step('content_reports: the client cannot forge, pre-triage or rewrite', async () => {
    failedWith(
      'inserting a report as someone else is rejected',
      await A.client.from('content_reports').insert({
        reporter_id: B.id,
        target_type: 'place',
        target_id: placeId,
        reason: 'spam',
      }),
      { code: '42501' },
    );

    failedWith(
      'a client cannot file an already-reviewed report',
      await A.client.from('content_reports').insert({
        target_type: 'place',
        target_id: placeId,
        reason: 'spam',
        status: 'reviewed',
      }),
      { code: '42501' },
    );

    failedWith(
      'reason must come from the enumerated list',
      await A.client
        .from('content_reports')
        .insert({ target_type: 'place', target_id: placeId, reason: 'meh' }),
      { code: '23514' },
    );

    failedWith(
      'target_type must come from the enumerated list',
      await A.client.from('content_reports').insert({
        target_type: 'planet',
        target_id: placeId,
        reason: 'spam',
      }),
      { code: '23514' },
    );

    failedWith(
      'details over 500 characters are rejected',
      await A.client.from('content_reports').insert({
        target_type: 'place',
        target_id: placeId,
        reason: 'spam',
        details: 'x'.repeat(501),
      }),
      { code: '23514' },
    );

    noError(
      'exactly 500 characters is allowed',
      await A.client.from('content_reports').insert({
        target_type: 'memory',
        target_id: someUuid(),
        reason: 'other',
        details: 'x'.repeat(500),
      }),
    );

    // No UPDATE/DELETE grant + no policy: a report is an immutable statement.
    failedWith(
      'a client cannot edit its own report',
      await A.client.from('content_reports').update({ status: 'resolved' }).eq('reporter_id', A.id),
      { code: '42501' },
    );
    failedWith(
      'a client cannot delete its own report',
      await A.client.from('content_reports').delete().eq('reporter_id', A.id),
      { code: '42501' },
    );

    noError(
      'moderation can triage a report',
      await admin.from('content_reports').update({ status: 'resolved' }).eq('reporter_id', A.id),
    );
    const resolved = await admin
      .from('content_reports')
      .select('status')
      .eq('reporter_id', A.id)
      .not('status', 'eq', 'open');
    ok('the triage update landed', rows(resolved).length > 0, show(rows(resolved)));
  });

  await step('user_blocks: directional, owner-scoped, idempotent-safe', async () => {
    noError(
      'a user can block another user',
      await A.client.from('user_blocks').insert({ blocked_id: C.id }),
    );

    const mine = await A.client.from('user_blocks').select('blocked_id');
    eq(
      'the blocker sees their block list',
      rows(mine).map((r) => r.blocked_id),
      [C.id],
    );

    const theirs = await C.client.from('user_blocks').select('blocked_id');
    eq('the blocked user does not see the row (no notification surface)', rows(theirs).length, 0);

    failedWith(
      'a user cannot block on someone else’s behalf',
      await A.client.from('user_blocks').insert({ blocker_id: B.id, blocked_id: C.id }),
      { code: '42501' },
    );
    failedWith(
      'self-blocks are rejected',
      await A.client.from('user_blocks').insert({ blocked_id: A.id }),
      { code: '23514' },
    );
    failedWith(
      'duplicate blocks are rejected',
      await A.client.from('user_blocks').insert({ blocked_id: C.id }),
      { code: '23505' },
    );

    const foreignDelete = await B.client
      .from('user_blocks')
      .delete()
      .eq('blocker_id', A.id)
      .select();
    eq('another user cannot delete your block', rows(foreignDelete).length, 0);

    const ownDelete = await A.client.from('user_blocks').delete().eq('blocked_id', C.id).select();
    eq('the blocker can unblock', rows(ownDelete).length, 1);
  });

  await step('block_partner_and_unpair: validation happens before any write', async () => {
    const invite = await A.client.rpc('create_invite_code');
    noError('A mints an invite', invite);
    const redeemed = await B.client.rpc('redeem_invite_code', { p_code: firstRow(invite)?.code });
    noError('B redeems it', redeemed);
    coupleId = redeemed.data?.couple_id;
    ok('the couple is active', typeof coupleId === 'string', show(coupleId));

    failedWith(
      'an unpaired user cannot block a partner',
      await C.client.rpc('block_partner_and_unpair'),
      { needle: 'not_paired' },
    );
    failedWith(
      'an unknown reason is rejected',
      await A.client.rpc('block_partner_and_unpair', { p_reason: 'meh' }),
      { needle: 'invalid_reason' },
    );
    failedWith(
      'over-long details are rejected',
      await A.client.rpc('block_partner_and_unpair', {
        p_reason: 'spam',
        p_details: 'x'.repeat(501),
      }),
      { needle: 'details_too_long' },
    );

    const untouched = await admin.from('user_blocks').select('blocker_id').eq('blocker_id', A.id);
    eq('a rejected call wrote no block row', rows(untouched).length, 0);
  });

  await step('block_partner_and_unpair: block + report + unpair in one call', async () => {
    const result = await A.client.rpc('block_partner_and_unpair', {
      p_reason: 'harassment',
      p_details: '   constant pinging   ',
    });
    noError('the RPC succeeds', result);

    const blocks = await admin
      .from('user_blocks')
      .select('blocker_id, blocked_id')
      .eq('blocker_id', A.id);
    eq('the block row points at the partner', rows(blocks), [
      { blocker_id: A.id, blocked_id: B.id },
    ]);

    const report = await admin
      .from('content_reports')
      .select('target_type, target_id, reason, details')
      .eq('reporter_id', A.id)
      .eq('target_type', 'user');
    const reportRow = rows(report)[0];
    eq('a user report was filed for the same target', reportRow?.target_id, B.id);
    eq('the reason is carried over', reportRow?.reason, 'harassment');
    eq('details are trimmed by the RPC', reportRow?.details, 'constant pinging');

    const profiles = await admin.from('profiles').select('id, couple_id').in('id', [A.id, B.id]);
    eq(
      'both profiles are unpaired',
      rows(profiles).map((row) => row.couple_id),
      [null, null],
    );

    const couple = await admin
      .from('couples')
      .select('status, purge_after')
      .eq('id', coupleId)
      .single();
    eq('the couple is archived, not deleted', couple.data?.status, 'unpaired');
    ok('the 30-day purge window is set', Boolean(couple.data?.purge_after), show(couple));

    failedWith(
      'blocking again with no active partner fails cleanly',
      await A.client.rpc('block_partner_and_unpair'),
      { needle: 'not_paired' },
    );
  });

  await step('redeem_invite_code v3: a block vetoes re-pairing (both directions)', async () => {
    const freshFromA = await A.client.rpc('create_invite_code');
    noError('A mints a fresh code after the block', freshFromA);
    const blockedRedeem = await B.client.rpc('redeem_invite_code', {
      p_code: firstRow(freshFromA)?.code,
    });
    ok(
      'B (the blocked side) cannot re-pair with A',
      !blockedRedeem.error &&
        blockedRedeem.data?.ok === false &&
        blockedRedeem.data?.error === 'blocked',
      show(blockedRedeem.data ?? blockedRedeem.error?.message),
    );

    const freshFromB = await B.client.rpc('create_invite_code');
    noError('B mints a code too', freshFromB);
    const reverseRedeem = await A.client.rpc('redeem_invite_code', {
      p_code: firstRow(freshFromB)?.code,
    });
    ok(
      'A (the blocker) cannot re-pair with B either',
      !reverseRedeem.error &&
        reverseRedeem.data?.ok === false &&
        reverseRedeem.data?.error === 'blocked',
      show(reverseRedeem.data ?? reverseRedeem.error?.message),
    );

    const stillUnpaired = await admin.from('profiles').select('couple_id').in('id', [A.id, B.id]);
    eq(
      'nobody got paired by the vetoed attempts',
      rows(stillUnpaired).map((row) => row.couple_id),
      [null, null],
    );
  });

  await step('unblocking restores pairing (blocks are not permanent bans)', async () => {
    const unblock = await A.client.from('user_blocks').delete().eq('blocked_id', B.id).select();
    eq('A removes the block', rows(unblock).length, 1);

    const invite = await A.client.rpc('create_invite_code');
    noError('A mints another code', invite);
    const redeemed = await B.client.rpc('redeem_invite_code', { p_code: firstRow(invite)?.code });
    ok(
      'B pairs successfully now that the block is gone',
      !redeemed.error && redeemed.data?.ok === true,
      show(redeemed.data ?? redeemed.error?.message),
    );
  });

  await step('deleting an account cascades its moderation rows', async () => {
    const D = await makeUser('d');
    noError(
      'D files a report',
      await D.client
        .from('content_reports')
        .insert({ target_type: 'daily_snap', target_id: someUuid(), reason: 'privacy' }),
    );
    noError('D blocks A', await D.client.from('user_blocks').insert({ blocked_id: A.id }));

    const seeded = await admin.from('content_reports').select('id').eq('reporter_id', D.id);
    eq('the rows exist before deletion', rows(seeded).length, 1);

    const deleted = await admin.auth.admin.deleteUser(D.id);
    noError('the account is deleted', deleted);

    const afterReports = await admin.from('content_reports').select('id').eq('reporter_id', D.id);
    const afterBlocks = await admin.from('user_blocks').select('blocker_id').eq('blocker_id', D.id);
    eq('their reports cascade away', rows(afterReports).length, 0);
    eq('their blocks cascade away', rows(afterBlocks).length, 0);

    // 0027 grants no update at all: the queue can only ever be added to by
    // clients, and removed by deleting the reporter.
    const anonDelete = await createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
      .from('content_reports')
      .delete()
      .eq('reporter_id', A.id);
    failedWith('anon cannot clean up the queue', anonDelete, { code: '42501' });

    delete users.d;
  });
} finally {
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
  log(`All ${checks} moderation checks passed.`);
}
