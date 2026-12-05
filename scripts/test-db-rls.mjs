#!/usr/bin/env node
/**
 * scripts/test-db-rls.mjs — live RLS / retention integration tests.
 *
 * Boots four throwaway users against the LOCAL Supabase stack, then proves the
 * invariants that static migration tests cannot: cross-couple isolation, the
 * 30-day unpair retention window, single-active-couple enforcement, daily-snap
 * consumption + streaks, invite hardening, the 18+ gate and bucket caps.
 *
 *   npm run test:db        (needs `supabase start` + `supabase db reset`)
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
  console.error(`Refusing to run destructive RLS tests against ${stack.url}.`);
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

function failedAs(label, response, reason) {
  const got = response?.error
    ? `unexpected error: ${response.error.message}`
    : show(response?.data);
  ok(
    label,
    !response?.error && response?.data?.ok === false && response.data.error === reason,
    `expected { ok: false, error: '${reason}' }, got ${got}`,
  );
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
const sameInstant = (a, b) =>
  Boolean(a) && Boolean(b) && new Date(a).getTime() === new Date(b).getTime();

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
const password = `Rls-${stamp}-check!`;
const today = new Date().toISOString().slice(0, 10);
const users = {};

async function makeUser(tag) {
  const email = `rls-${stamp}-${tag}@example.test`;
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
let D;
let E;

let AB = null;
let AABB = null;
let sharedMemory = null;
let preDeleted = null;
let personalMemory = null;
let snapA = null;

try {
  A = await makeUser('a');
  B = await makeUser('b');
  C = await makeUser('c');
  D = await makeUser('d');
  E = await makeUser('e');

  await step('pairing: server-minted invite, single use', async () => {
    const invite = await A.client.rpc('create_invite_code');
    noError('create_invite_code succeeds for an unpaired user', invite);
    const code = firstRow(invite)?.code;
    ok(
      'invite code is 6 chars from the unambiguous alphabet',
      typeof code === 'string' && /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(code),
      show(code),
    );

    const redeemed = await B.client.rpc('redeem_invite_code', { p_code: code });
    noError('partner redeems the code', redeemed);
    AB = redeemed.data?.couple_id;
    ok(
      'redeem_invite_code returns the new couple id',
      typeof AB === 'string' && AB.length === 36,
      show(AB),
    );

    const couple = await A.client
      .from('couples')
      .select('status, user_a_id, user_b_id')
      .eq('id', AB)
      .single();
    eq(
      'the couple is active with both members',
      [couple.data?.status, couple.data?.user_b_id],
      ['active', B.id],
    );

    const profiles = await admin.from('profiles').select('id, couple_id').in('id', [A.id, B.id]);
    eq(
      'both profiles point at the couple',
      rows(profiles).every((p) => p.couple_id === AB),
      true,
    );

    isError(
      'a paired user cannot mint another invite',
      await A.client.rpc('create_invite_code'),
      'already_paired',
    );
  });

  await step('cross-couple isolation', async () => {
    const created = await A.client
      .from('memories')
      .insert({ couple_id: AB, created_by: A.id, title: 'shared', memory_date: today })
      .select('id')
      .single();
    noError('a member can add a couple memory', created);
    sharedMemory = created.data?.id;

    eq(
      'a stranger reads no couple memories',
      rows(await C.client.from('memories').select('id').eq('id', sharedMemory)).length,
      0,
    );
    eq(
      'a stranger updates no couple memories',
      rows(
        await C.client
          .from('memories')
          .update({ title: 'pwned' })
          .eq('id', sharedMemory)
          .select('id'),
      ).length,
      0,
    );
    isError(
      'a stranger cannot attach a row to the couple',
      await C.client
        .from('memories')
        .insert({ couple_id: AB, created_by: C.id, title: 'x', memory_date: today }),
      'row-level security',
    );
    eq(
      'a stranger cannot read the couple row',
      rows(await C.client.from('couples').select('id').eq('id', AB)).length,
      0,
    );

    const personal = await A.client
      .from('memories')
      .insert({ couple_id: null, created_by: A.id, title: 'solo', memory_date: today })
      .select('id')
      .single();
    noError('a member can keep a personal memory while paired', personal);
    personalMemory = personal.data?.id;
    eq(
      'the partner cannot read a personal memory',
      rows(await B.client.from('memories').select('id').eq('id', personalMemory)).length,
      0,
    );
    eq(
      'the owner still reads it',
      rows(await A.client.from('memories').select('id').eq('id', personalMemory)).length,
      1,
    );
  });

  await step('daily snaps: consumption and streaks', async () => {
    const snap = await A.client
      .from('daily_snaps')
      .insert({
        couple_id: AB,
        sender_id: A.id,
        media_path: `rls/${stamp}/a.jpg`,
        caption: 'hi',
        view_mode: 'once',
      })
      .select('id')
      .single();
    noError('a member can send a snap', snap);
    snapA = snap.data?.id;

    const opened = await B.client.rpc('view_daily_snap', { p_snap_id: snapA });
    noError('the partner opens the snap', opened);
    const view = firstRow(opened);
    eq('one view spends a once-mode snap', [view?.views_count, view?.consumed], [1, true]);
    eq('the media path is returned for the client', view?.media_path, `rls/${stamp}/a.jpg`);
    isError(
      'a spent snap cannot be reopened',
      await B.client.rpc('view_daily_snap', { p_snap_id: snapA }),
      'already_viewed',
    );

    const senderView = await A.client.rpc('view_daily_snap', { p_snap_id: snapA });
    noError('the sender can still read their own snap', senderView);
    const senderRow = firstRow(senderView);
    eq(
      'sender reads never consume a view',
      [senderRow?.views_count, senderRow?.consumed],
      [1, true],
    );

    isError(
      'a stranger cannot open the snap',
      await C.client.rpc('view_daily_snap', { p_snap_id: snapA }),
      'not_authorized',
    );

    // Viewing must not soft-delete anything, otherwise the streak would break.
    const afterViews = await A.client
      .from('daily_snaps')
      .select('deleted_at, views_count')
      .eq('id', snapA)
      .single();
    eq(
      'viewing never soft-deletes the snap',
      [afterViews.data?.deleted_at, afterViews.data?.views_count],
      [null, 1],
    );

    const partnerSnap = await B.client
      .from('daily_snaps')
      .insert({ couple_id: AB, sender_id: B.id, media_path: `rls/${stamp}/b.jpg` })
      .select('id')
      .single();
    noError('the partner sends a snap too', partnerSnap);

    const couple = await A.client
      .from('couples')
      .select('streak_count, last_streak_date')
      .eq('id', AB)
      .single();
    eq('both partners snapping today starts the streak at 1', couple.data?.streak_count, 1);
    const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      new Date(),
    );
    eq('the streak day is the couple-local day, not UTC', couple.data?.last_streak_date, istDay);

    const tamper = await A.client
      .from('daily_snaps')
      .update({ views_count: 99 })
      .eq('id', snapA)
      .select('id');
    eq('a direct UPDATE of the view counter is filtered by RLS', rows(tamper).length, 0);
    const unchanged = await A.client
      .from('daily_snaps')
      .select('views_count')
      .eq('id', snapA)
      .single();
    eq('the counter is unchanged', unchanged.data?.views_count, 1);
  });

  await step('swipes: idempotent record_swipe + match detection', async () => {
    const place = await admin
      .from('places')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();
    ok('the seed provides at least one active place', Boolean(place.data?.id), show(place.error));
    const placeId = place.data?.id;

    const solo = await A.client.rpc('record_swipe', { p_place_id: placeId, p_decision: 'like' });
    noError('a member can record a like', solo);
    eq('a one-sided like is not a match', firstRow(solo)?.matched, false);

    const mutual = await B.client.rpc('record_swipe', { p_place_id: placeId, p_decision: 'like' });
    eq('a reciprocal like reports the match', firstRow(mutual)?.matched, true);

    const replay = await A.client.rpc('record_swipe', { p_place_id: placeId, p_decision: 'pass' });
    noError('a replay is a no-op, not an error', replay);
    const stored = await admin
      .from('swipes')
      .select('decision')
      .eq('user_id', A.id)
      .eq('place_id', placeId)
      .maybeSingle();
    eq('a replay does not overwrite the original decision', stored.data?.decision, 'like');

    isError(
      'an unknown place is rejected',
      await A.client.rpc('record_swipe', {
        p_place_id: '00000000-0000-0000-0000-000000000000',
        p_decision: 'like',
      }),
      'invalid_place',
    );
  });

  await step('retention: unpair archives for 30 days', async () => {
    const doomed = await A.client
      .from('memories')
      .insert({ couple_id: AB, created_by: A.id, title: 'already deleted', memory_date: today })
      .select('id')
      .single();
    noError('a member can pre-delete a memory', doomed);
    preDeleted = doomed.data?.id;
    await A.client
      .from('memories')
      .update({ deleted_at: '2020-01-01T00:00:00+00:00' })
      .eq('id', preDeleted);

    noError('unpair_me succeeds', await A.client.rpc('unpair_me'));

    const archived = await admin
      .from('couples')
      .select('status, unpaired_at, purge_after, user_a_id, user_b_id')
      .eq('id', AB)
      .single();
    eq('the couple is archived instead of destroyed', archived.data?.status, 'unpaired');
    ok(
      'both member ids survive so the pair is still recognisable',
      new Set([archived.data?.user_a_id, archived.data?.user_b_id]).size === 2,
      show([archived.data?.user_a_id, archived.data?.user_b_id]),
    );
    const days = Math.round(
      (new Date(archived.data?.purge_after).getTime() - Date.now()) / 86400000,
    );
    eq('purge is scheduled 30 days out', days, 30);

    const shared = await admin
      .from('memories')
      .select('deleted_at')
      .eq('id', sharedMemory)
      .single();
    ok(
      'the shared memory is soft-deleted at the unpair instant',
      sameInstant(shared.data?.deleted_at, archived.data?.unpaired_at),
      show([shared.data?.deleted_at, archived.data?.unpaired_at]),
    );

    const personal = await admin
      .from('memories')
      .select('couple_id, deleted_at')
      .eq('id', personalMemory)
      .single();
    eq(
      'a personal memory is untouched by the unpair',
      [personal.data?.couple_id, personal.data?.deleted_at],
      [null, null],
    );

    const pre = await admin.from('memories').select('deleted_at').eq('id', preDeleted).single();
    eq(
      'a row deleted by the user keeps its own deleted_at',
      new Date(pre.data?.deleted_at).getTime(),
      Date.parse('2020-01-01T00:00:00Z'),
    );

    const profiles = await admin.from('profiles').select('id, couple_id').in('id', [A.id, B.id]);
    eq(
      'both profiles are unlinked',
      rows(profiles).every((p) => p.couple_id === null),
      true,
    );
  });

  await step('retention: re-pair inside 30 days restores the shared content', async () => {
    const invite = await A.client.rpc('create_invite_code');
    noError('the unpair frees the account to invite again', invite);
    const code = firstRow(invite)?.code;
    const redeemed = await B.client.rpc('redeem_invite_code', { p_code: code });
    noError('the same partner can re-pair', redeemed);
    AABB = redeemed.data?.couple_id;
    ok('a fresh couple is created', AABB !== AB && typeof AABB === 'string', show(AABB));

    const restored = await admin
      .from('memories')
      .select('couple_id, deleted_at')
      .eq('id', sharedMemory)
      .single();
    eq(
      'the shared memory is restored into the new couple',
      [restored.data?.couple_id, restored.data?.deleted_at],
      [AABB, null],
    );

    const stillDeleted = await admin
      .from('memories')
      .select('deleted_at')
      .eq('id', preDeleted)
      .single();
    ok(
      'a row the user deleted before the unpair stays deleted',
      stillDeleted.data?.deleted_at !== null,
      show(stillDeleted.data),
    );

    const archive = await admin.from('couples').select('purge_after').eq('id', AB).single();
    eq('the archive is no longer scheduled for purge', archive.data?.purge_after, null);

    isError(
      'a used code cannot be redeemed twice',
      await C.client.rpc('redeem_invite_code', { p_code: code }),
      'already_used',
    );
  });

  await step('invite hardening', async () => {
    const ownInvite = await C.client.rpc('create_invite_code');
    const ownCode = firstRow(ownInvite)?.code;
    noError('an unpaired user can mint a code', ownInvite);
    isError(
      'you cannot redeem your own code',
      await C.client.rpc('redeem_invite_code', { p_code: ownCode }),
      'self_code',
    );

    await admin
      .from('invite_codes')
      .update({ expires_at: new Date(Date.now() - 60000).toISOString() })
      .eq('code', ownCode);
    failedAs(
      'an expired code is rejected',
      await D.client.rpc('redeem_invite_code', { p_code: ownCode }),
      'expired',
    );

    isError(
      'a client cannot mint a code for a couple it does not own',
      await C.client
        .from('invite_codes')
        .insert({ code: 'ZZZZZ9', couple_id: AABB, created_by: C.id }),
      'row-level security',
    );

    // Five failed redemptions commit (the failure is returned, not raised), so
    // the sixth attempt inside 15 minutes is locked out.
    failedAs(
      'an unknown code is rejected',
      await E.client.rpc('redeem_invite_code', { p_code: 'QQQQQQ' }),
      'invalid',
    );
    for (let i = 0; i < 4; i += 1) {
      failedAs(
        `bad redemption ${i + 2} of 5 is rejected`,
        await E.client.rpc('redeem_invite_code', { p_code: 'QQQQQQ' }),
        'invalid',
      );
    }
    const ledger = await admin
      .from('redeem_attempts')
      .select('user_id', { count: 'exact', head: true })
      .eq('user_id', E.id);
    eq('the five bad redemptions were committed to the ledger', ledger.count, 5);
    failedAs(
      'the sixth bad redemption inside 15 minutes is rate limited',
      await E.client.rpc('redeem_invite_code', { p_code: 'QQQQQQ' }),
      'rate_limited',
    );

    // A failed redemption rolls its transaction back, so the cap that can hold
    // is on minting: 10 codes per rolling hour.
    const minted = [];
    for (let i = 0; i < 10; i += 1) {
      minted.push(await E.client.rpc('create_invite_code'));
    }
    noError('the first ten mints inside an hour succeed', minted[9]);
    isError(
      'the eleventh mint inside an hour is rate limited',
      await E.client.rpc('create_invite_code'),
      'rate_limited',
    );
  });

  await step('consent: 18+ gate and acceptance timestamps', async () => {
    const recent = new Date(Date.now() - 10 * 365 * 86400000).toISOString().slice(0, 10);
    isError(
      'an under-18 birth_date is rejected',
      await D.client.from('profiles').update({ birth_date: recent }).eq('id', D.id).select('id'),
      'underage',
    );
    const adult = await D.client
      .from('profiles')
      .update({ birth_date: '1990-01-01', terms_accepted_at: new Date().toISOString() })
      .eq('id', D.id)
      .select('age_verified_at, terms_accepted_at')
      .single();
    noError('an adult birth_date is accepted', adult);
    ok(
      'age_verified_at is stamped server-side',
      Boolean(adult.data?.age_verified_at),
      show(adult.data),
    );
    ok('terms_accepted_at is stored', Boolean(adult.data?.terms_accepted_at), show(adult.data));
  });

  await step('single active couple + purge RPCs', async () => {
    isError(
      'a second active couple for the same user is rejected',
      await admin
        .from('couples')
        .insert({ user_a_id: C.id, user_b_id: A.id, status: 'active' })
        .select('id'),
      'already_in_active_couple',
    );

    const purgeSnaps = await admin.rpc('purge_expired_daily_snaps');
    noError('service role can purge expired snaps', purgeSnaps);
    ok(
      'the purge reports (bucket, media_path) rows',
      Array.isArray(purgeSnaps.data),
      show(purgeSnaps.data),
    );

    const purgeCouples = await admin.rpc('purge_expired_unpaired_couples');
    noError('service role can purge expired archives', purgeCouples);
    ok(
      'the archive purge reports (bucket, media_path) rows',
      Array.isArray(purgeCouples.data),
      show(purgeCouples.data),
    );
    isError(
      'clients cannot run the archive purge',
      await A.client.rpc('purge_expired_unpaired_couples'),
      'permission denied',
    );
    isError(
      'clients cannot run the wishlist sweeper',
      await A.client.rpc('expire_old_wishlist'),
      'permission denied',
    );
  });

  await step('storage: bucket caps are enforced server-side', async () => {
    const buckets = await admin.storage.listBuckets();
    noError('service role can list buckets', buckets);
    const byId = new Map((buckets.data ?? []).map((bucket) => [bucket.id, bucket]));
    for (const id of ['memory-media', 'daily-snaps', 'avatars']) {
      const bucket = byId.get(id);
      ok(`the ${id} bucket exists`, Boolean(bucket), show([...byId.keys()]));
      const limit = bucket?.fileSizeLimit ?? bucket?.file_size_limit;
      eq(`the ${id} bucket caps uploads at 10 MB`, Number(limit), 10485760);
      const mimes = bucket?.allowedMimeTypes ?? bucket?.allowed_mime_types ?? [];
      ok(
        `the ${id} bucket only accepts images`,
        mimes.includes('image/jpeg') && mimes.includes('image/webp'),
        show(mimes),
      );
    }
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
  log(`All ${checks} database checks passed.`);
}
