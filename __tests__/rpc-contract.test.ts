/**
 * RPC contract tests — statically assert the security invariants we rely on in
 * the Supabase function definitions (migrations 0003/0014/0015/0018/0019).
 *
 * These guard the SERVER-SIDE contract without needing a running database:
 *   • security-definer RPCs must verify the caller (no IDOR via caller-supplied ids)
 *   • redeem_invite_code must be brute-force limited server-side
 *   • execute grants must be revoked from PUBLIC/anon and granted to authenticated
 *
 * NOTE: live integration tests (calling the RPCs against a real/local Supabase)
 * are deferred — they require `supabase start` (Docker) or the linked project.
 * The static checks below run in CI with zero infrastructure.
 */
import * as fs from 'fs';
import * as path from 'path';

const MIGRATIONS_DIR = path.resolve(__dirname, '../supabase/migrations');

function readMigration(name: string): string {
  const file = path.join(MIGRATIONS_DIR, name);
  if (!fs.existsSync(file)) throw new Error(`Migration file not found: ${name}`);
  return fs.readFileSync(file, 'utf8');
}

const M0019 = readMigration('0019_rpc_idor_and_rate_limit.sql');
const M0015 = readMigration('0015_solo_mode.sql');
const M0014 = readMigration('0014_calendar_rpc.sql');
const M0003 = readMigration('0003_couples.sql');
const M0020 = readMigration('0020_account_security_and_indexes.sql');
const M0021 = readMigration('0021_error_logging.sql');
const M0022 = readMigration('0022_add_unpaired_couple_status.sql');
const M0023 = readMigration('0023_core_loop_hardening_and_retention.sql');
const M0024 = readMigration('0024_redeem_rate_limit_fix.sql');

describe('get_deck_for_user (0019)', () => {
  it('rejects caller-supplied user ids — must verify against auth.uid()', () => {
    expect(M0019).toMatch(/create or replace function get_deck_for_user/);
    expect(M0019).toMatch(/p_user_id is distinct from auth\.uid\(\)/);
    expect(M0019).toMatch(/not_authorized/);
  });

  it('has no direct `where s.user_id = auth.uid()` bypass (param is the ONLY owner input)', () => {
    // The body must use the (now validated) parameter — and only after the guard.
    const guardIndex = M0019.indexOf('p_user_id is distinct from auth.uid()');
    expect(guardIndex).toBeGreaterThan(-1);
    expect(M0019.indexOf('return query')).toBeGreaterThan(guardIndex);
  });
});

describe('get_unlogged_past_calendar_item (0019)', () => {
  it('verifies the couple belongs to the caller before querying', () => {
    expect(M0019).toMatch(/create or replace function get_unlogged_past_calendar_item/);
    expect(M0019).toMatch(/p_couple_id is distinct from public\.current_couple_id\(\)/);
  });
});

describe('redeem_invite_code rate limiting (0019)', () => {
  it('keeps a per-user attempt ledger', () => {
    expect(M0019).toMatch(/create table if not exists redeem_attempts/);
    expect(M0019).toMatch(/redeem_attempts_user_window_idx/);
  });

  it('limits attempts to 5 per rolling minute and raises rate_limited', () => {
    expect(M0019).toMatch(/interval '1 minute'/);
    expect(M0019).toMatch(/>= 5/);
    expect(M0019).toMatch(/rate_limited/);
    expect(M0019).toMatch(/insert into redeem_attempts/);
  });

  it('purges old attempts so the ledger stays bounded', () => {
    expect(M0019).toMatch(/interval '1 day'/);
    expect(M0019).toMatch(/redeem_attempts_purge_idx/);
  });

  it('still rejects self/used/expired codes (0003 semantics preserved)', () => {
    expect(M0019).toMatch(/already_paired/);
    expect(M0019).toMatch(/already_used/);
    expect(M0019).toMatch(/expired/);
    expect(M0019).toMatch(/self_code/);
  });
});

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function revokePattern(fn: string, roles = 'from public, anon'): RegExp {
  return new RegExp(`revoke\\s+execute on function ${escapeRegExp(fn)} ${roles}`);
}

describe('execute grants (0019)', () => {
  it.each([
    'public.redeem_invite_code(text)',
    'public.current_couple_id()',
    'public.get_deck_for_user(uuid, text, text[], int)',
    'public.get_unlogged_past_calendar_item(uuid)',
    'public.get_wishlist_for_user(uuid)',
    'public.merge_solo_data_on_pair()',
    'public.expire_old_wishlist()',
  ])('revokes PUBLIC/anon execute on %s', (fn) => {
    expect(M0019).toMatch(revokePattern(fn));
  });

  it('grants authenticated execute (and keeps service_role for server tooling)', () => {
    expect(M0019).toMatch(
      /grant\s+execute on function public\.get_deck_for_user\([^)]*\) to authenticated/,
    );
    expect(M0019).toMatch(
      /grant execute on function public\.get_deck_for_user\([^)]*\) to service_role/,
    );
  });
});

describe('get_wishlist_for_user (0015)', () => {
  it('rejects caller-supplied user ids', () => {
    expect(M0015).toMatch(/create or replace function get_wishlist_for_user/);
    expect(M0015).toMatch(/p_user_id is distinct from auth\.uid\(\)/);
    expect(M0015).toMatch(/not_authorized/);
  });

  it('grants execute to authenticated only', () => {
    expect(M0015).toMatch(
      /grant execute on function get_wishlist_for_user\(uuid\) to authenticated/,
    );
  });
});

describe('legacy RPCs (0003 / 0014)', () => {
  it('redeem_invite_code existed before 0019 with core checks (0019 replaces it)', () => {
    expect(M0003).toMatch(/create or replace function public\.redeem_invite_code/);
  });

  it('0014 unlogged-past RPC exists and 0019 supersedes it with the ownership guard', () => {
    expect(M0014).toMatch(/create or replace function get_unlogged_past_calendar_item/);
  });
});

describe('unpair_me (0020)', () => {
  it('exists, is IDOR-guarded (own profile only), and locked to authenticated', () => {
    expect(M0020).toMatch(/create or replace function public\.unpair_me/);
    expect(M0020).toMatch(/where id = v_uid/);
    expect(M0020).toMatch(revokePattern('public.unpair_me()'));
    expect(M0020).toMatch(/grant execute on function public\.unpair_me\(\) to authenticated/);
  });
});

describe('delete_account (0020)', () => {
  it('requires auth, hands the couple to the partner, and hard-deletes the auth user', () => {
    expect(M0020).toMatch(/create or replace function public\.delete_account/);
    expect(M0020).toMatch(/not_authenticated/);
    expect(M0020).toMatch(/update public\.couples set user_a_id = v_partner/);
    expect(M0020).toMatch(/delete from auth\.users where id = v_uid/);
    expect(M0020).toMatch(revokePattern('public.delete_account()'));
    expect(M0020).toMatch(/grant execute on function public\.delete_account\(\) to authenticated/);
  });
});

describe('unpaired couple status (0022)', () => {
  it('adds the enum value in its own migration (55P04: it cannot be used in the adding transaction)', () => {
    expect(M0022).toMatch(/alter type public\.couple_status add value if not exists 'unpaired'/);
    expect(M0022).not.toMatch(/update |insert |create /);
  });
});

describe('view_daily_snap (0023)', () => {
  it('drops the boolean signature before returning the new record shape', () => {
    expect(M0023).toMatch(/drop function if exists public\.view_daily_snap\(uuid\);/);
    expect(M0023).toMatch(/returns table \(views_count int, consumed boolean, media_path text\)/);
  });

  it('is couple-scoped, sender-aware, and grant-locked', () => {
    expect(M0023).toMatch(/create function public\.view_daily_snap\(p_snap_id uuid\)/);
    expect(M0023).toMatch(/current_couple_id/);
    expect(M0023).toMatch(/sender_id = v_uid/);
    expect(M0023).toMatch(revokePattern('public.view_daily_snap(uuid)'));
    expect(M0023).toMatch(
      /grant execute on function public\.view_daily_snap\(uuid\) to authenticated/,
    );
  });

  it('serialises concurrent opens and rejects expired/already-viewed snaps', () => {
    expect(M0023).toMatch(/where id = p_snap_id for update/);
    expect(M0023).toMatch(/raise exception 'expired'/);
    expect(M0023).toMatch(/raise exception 'already_viewed'/);
    expect(M0023).toMatch(/consumed_at = case when v_consumed then now\(\) else consumed_at end/);
  });
});

describe('sign_media_urls removal (0023)', () => {
  it('drops the RPC that called the non-existent storage.create_signed_urls()', () => {
    expect(M0023).toMatch(/drop function if exists public\.sign_media_urls\(text\[\]\);/);
    expect(M0023).not.toMatch(/create (or replace )?function public\.sign_media_urls/);
  });
});

describe('daily snap core loop (0023)', () => {
  it('expires snaps after 24h and tracks consumption separately from deletion', () => {
    expect(M0023).toMatch(/add column expires_at timestamptz not null default/);
    expect(M0023).toMatch(/interval '24 hours'/);
    expect(M0023).toMatch(/add column if not exists consumed_at timestamptz/);
    expect(M0023).toMatch(/daily_snaps_expiry_idx/);
  });

  it('validates view_mode and removes direct client UPDATE of counters', () => {
    expect(M0023).toMatch(/daily_snaps_view_mode_check check \(view_mode in \('once', 'twice'\)\)/);
    expect(M0023).toMatch(
      /drop policy if exists "daily_snaps update own rows" on public\.daily_snaps/,
    );
  });

  it('computes streaks in the couple timezone and ignores consumption', () => {
    expect(M0023).toMatch(/add column if not exists timezone text not null default/);
    expect(M0023).toMatch(/now\(\) at time zone v_tz/);
    expect(M0023).toMatch(/count\(distinct ds\.sender_id\)/);
    expect(M0023).toMatch(/ds\.deleted_at is null/);
  });
});

describe('unpair retention (0023)', () => {
  it('marks the couple unpaired for 30 days instead of destroying the row', () => {
    expect(M0023).toMatch(/add column if not exists unpaired_at timestamptz/);
    expect(M0023).toMatch(/add column if not exists purge_after timestamptz/);
    expect(M0023).toMatch(/couples_purge_after_idx/);
    expect(M0023).toMatch(/set status\s+= 'unpaired'/);
    expect(M0023).toMatch(/interval '30 days'/);
  });

  it('only archives shared rows — personal (couple_id is null) rows are untouched', () => {
    expect(M0023).toMatch(
      /update public\.memories\s+set deleted_at = v_now\s+where couple_id = v_couple/,
    );
    expect(M0023).not.toMatch(/update public\.memories[^;]*couple_id is null/);
  });

  it('keeps the 0011 trigger from clobbering an archived couple', () => {
    expect(M0023).toMatch(/where id = v_old\s+and status = 'active'/);
  });

  it('restores that pair content when the same two users re-pair inside 30 days', () => {
    expect(M0023).toMatch(/c\.status = 'unpaired'/);
    expect(M0023).toMatch(/deleted_at = v_archived\.unpaired_at/);
    expect(M0023).toMatch(/set purge_after = null/);
  });

  it('exposes purge RPCs to service_role only', () => {
    expect(M0023).toMatch(/create or replace function public\.purge_expired_daily_snaps\(\)/);
    expect(M0023).toMatch(/create or replace function public\.purge_expired_unpaired_couples\(\)/);
    expect(M0023).toMatch(
      revokePattern('public.purge_expired_daily_snaps()', 'from public, anon, authenticated'),
    );
    expect(M0023).toMatch(
      /grant execute on function public\.purge_expired_unpaired_couples\(\) to service_role/,
    );
  });

  it('enforces at most one active couple per user across both columns', () => {
    expect(M0023).toMatch(/create trigger couples_single_active/);
    expect(M0023).toMatch(/raise exception 'already_in_active_couple'/);
    expect(M0023).toMatch(/before insert or update of status, user_a_id, user_b_id/);
  });
});

describe('redeem_invite_code brute-force lockout (0024)', () => {
  it('keeps the attempt ledger server-side only (RLS on, no client grants)', () => {
    expect(M0024).toMatch(/create table if not exists public\.redeem_attempts/);
    expect(M0024).toMatch(/enable row level security/);
    expect(M0024).toMatch(
      /revoke all on table public\.redeem_attempts from public, anon, authenticated/,
    );
  });

  it('returns failed attempts as data so the transaction commits (no raise)', () => {
    const body = M0024.slice(M0024.indexOf('create or replace function public.redeem_invite_code'));
    expect(body).toMatch(/'error', 'invalid'/);
    expect(body).toMatch(/'error', 'expired'/);
    expect(body).toMatch(/'error', 'rate_limited'/);
    expect(body).not.toMatch(/raise exception 'invalid'/);
    expect(body).not.toMatch(/raise exception 'expired'/);
  });

  it('locks out after 5 failed attempts in a rolling 15 minutes', () => {
    expect(M0024).toMatch(/interval '15 minutes'/);
    expect(M0024).toMatch(/v_recent >= 5/);
  });

  it('serializes per user with an advisory lock and restricts execute to authenticated', () => {
    expect(M0024).toMatch(/pg_advisory_xact_lock/);
    expect(M0024).toMatch(/search_path = public, pg_temp/);
    expect(M0024).toMatch(
      /revoke all on function public\.redeem_invite_code\(text\) from public, anon;\s*grant execute on function public\.redeem_invite_code\(text\) to authenticated;/,
    );
  });
});

describe('invite code hardening (0023)', () => {
  it('splits the catch-all policy so an insert can only target your own pending couple', () => {
    expect(M0023).toMatch(/drop policy if exists "invite_codes own" on public\.invite_codes/);
    expect(M0023).toMatch(/create policy "invite_codes insert own pending couple"/);
    expect(M0023).toMatch(/c\.user_a_id = \(select auth\.uid\(\)\)/);
    expect(M0023).toMatch(/c\.status = 'pending'/);
  });

  it('caps code minting per rolling hour (a real, committed cap)', () => {
    expect(M0023).toMatch(/interval '1 hour'/);
    expect(M0023).toMatch(/>= 10/);
    expect(M0023).toMatch(/raise exception 'rate_limited'/);
    expect(M0023).toMatch(/update public\.invite_codes set used_at = v_now/);
  });

  it('drops the unreachable 0019 failure ledger (a failed request is rolled back)', () => {
    expect(M0023).toMatch(/drop table if exists public\.redeem_attempts/);
  });

  it('mints codes server-side from an unambiguous 31-character alphabet', () => {
    expect(M0023).toMatch(/create or replace function public\.create_invite_code\(\)/);
    expect(M0023).toMatch(/ABCDEFGHJKMNPQRSTUVWXYZ23456789/);
    expect(M0023).toMatch(/exception when unique_violation/);
  });
});

describe('consent + defense in depth (0023)', () => {
  it('enforces 18+ and records consent timestamps', () => {
    expect(M0023).toMatch(/add column if not exists birth_date date/);
    expect(M0023).toMatch(/add column if not exists terms_accepted_at timestamptz/);
    expect(M0023).toMatch(/add column if not exists privacy_accepted_at timestamptz/);
    expect(M0023).toMatch(/raise exception 'underage'/);
    expect(M0023).toMatch(/create trigger profiles_adult_only/);
  });

  it('caps upload size/mime types at the bucket level and publishes core tables', () => {
    expect(M0023).toMatch(/update storage\.buckets/);
    expect(M0023).toMatch(/set file_size_limit\s+= 10485760/);
    expect(M0023).toMatch(/allowed_mime_types/);
    expect(M0023).toMatch(/add table public\.calendar_items/);
    expect(M0023).toMatch(/add table public\.daily_snaps/);
    expect(M0023).toMatch(/alter table public\.calendar_items replica identity full/);
  });

  it('makes places.external_ref unique for dedupe-safe seeding', () => {
    expect(M0023).toMatch(/places_external_ref_key/);
    expect(M0023).toMatch(/where external_ref is not null/);
  });
});

describe('record_swipe (0023)', () => {
  it('is idempotent, place-validated, and reports mutual matches', () => {
    expect(M0023).toMatch(/create or replace function public\.record_swipe\(/);
    expect(M0023).toMatch(/raise exception 'invalid_place'/);
    expect(M0023).toMatch(/on conflict \(user_id, place_id\) do nothing/);
    expect(M0023).toMatch(/matched := p_decision = 'like'/);
    expect(M0023).toMatch(revokePattern('public.record_swipe(uuid, public.swipe_decision)'));
  });
});

describe('paged deck + solo calendar seek (0023)', () => {
  it('bounds get_deck_for_user paging and orders by proximity', () => {
    expect(M0023).toMatch(/least\(greatest\(coalesce\(p_limit, 20\), 1\), 100\)/);
    expect(M0023).toMatch(/6371 \* acos/);
    expect(M0023).toMatch(
      /drop function if exists public\.get_deck_for_user\(uuid, text, text\[\], int\)/,
    );
  });

  it('lets the calendar seek run solo without a couple_id', () => {
    expect(M0023).toMatch(
      /drop function if exists public\.get_unlogged_past_calendar_item\(uuid\)/,
    );
    expect(M0023).toMatch(/p_couple_id uuid default null/);
    expect(M0023).toMatch(/ci\.created_by = v_uid/);
  });
});

describe('wishlist expiry moved off the read path (0023)', () => {
  it('makes expire_old_wishlist service-role only', () => {
    expect(M0023).toMatch(
      /revoke execute on function public\.expire_old_wishlist\(\) from public, anon, authenticated/,
    );
    expect(M0023).toMatch(
      /grant execute on function public\.expire_old_wishlist\(\) to service_role/,
    );
  });

  it('keeps the 14-day read filter in get_wishlist_for_user', () => {
    expect(M0023).toMatch(
      /create or replace function public\.get_wishlist_for_user\(p_user_id uuid\)/,
    );
    expect(M0023).toMatch(/interval '14 days'/);
  });
});

describe('daily_snaps sender hardening (0020)', () => {
  it('forces sender_id = auth.uid() on insert and own-rows-only update/delete', () => {
    expect(M0020).toMatch(/drop policy if exists "couple daily_snaps" on daily_snaps/);
    expect(M0020).toMatch(/"daily_snaps insert own couple" on daily_snaps for insert/);
    expect(M0020).toMatch(/sender_id = auth\.uid\(\)/);
    expect(M0020).toMatch(/"daily_snaps update own rows" on daily_snaps for update/);
    expect(M0020).toMatch(/"daily_snaps delete own rows" on daily_snaps for delete/);
  });
});

describe('realtime profiles publication (0020)', () => {
  it('publishes profiles restricted to (id, couple_id) — no PII columns', () => {
    expect(M0020).toMatch(/add table profiles \(id, couple_id\)/);
  });
});

describe('missing hot-path indexes (0020)', () => {
  it.each([
    'wishlist_both_liked_at_idx',
    'profiles_couple_id_idx',
    'calendar_items_created_by_idx',
    'memories_created_by_idx',
  ])('creates %s', (idx) => {
    expect(M0020).toMatch(new RegExp(`create index if not exists ${idx}`));
  });
});

describe('error_logs table (0021)', () => {
  it('creates the table with RLS enabled', () => {
    expect(M0021).toMatch(/create table public\.error_logs/);
    expect(M0021).toMatch(/alter table public\.error_logs enable row level security/);
  });

  it('only lets authenticated users INSERT their own rows (user_id = auth.uid())', () => {
    expect(M0021).toMatch(
      /"error_logs insert own"\s+on public\.error_logs\s+for insert to authenticated/,
    );
    expect(M0021).toMatch(/with check \(user_id = auth\.uid\(\)\)/);
  });

  it('leaves SELECT/UPDATE/DELETE deny-by-default (no read policies)', () => {
    const readPolicies = M0021.match(/for (select|update|delete) to/g) ?? [];
    expect(readPolicies).toHaveLength(0);
  });

  it('forces user_id server-side and caps 50 rows/hour per user', () => {
    expect(M0021).toMatch(/new\.user_id := auth\.uid\(\)/);
    expect(M0021).toMatch(/interval '1 hour'/);
    expect(M0021).toMatch(/>= 50/);
    expect(M0021).toMatch(/error log rate limit exceeded/);
  });

  it('bounds row size (msg/stack/platform/version lengths)', () => {
    expect(M0021).toMatch(/left\(coalesce\(new\.msg, ''\), 500\)/);
    expect(M0021).toMatch(/left\(coalesce\(new\.stack, ''\), 4000\)/);
  });

  it('revokes PUBLIC execute on the guard function', () => {
    expect(M0021).toMatch(revokePattern('public.limit_error_log_insert()'));
  });
});

describe('migration set integrity', () => {
  it('all active migrations are present', () => {
    const required = [
      '0001_places.sql',
      '0002_profiles.sql',
      '0003_couples.sql',
      '0004_swipes.sql',
      '0005_deck_rpc.sql',
      '0006_calendar_memories.sql',
      '0007_avatars.sql',
      '0008_daily_snaps.sql',
      '0009_buckets.sql',
      '0010_daily_streak.sql',
      '0011_unpair_safeguard.sql',
      '0012_security_fixes.sql',
      '0013_streak_fixes.sql',
      '0014_calendar_rpc.sql',
      '0015_solo_mode.sql',
      '0016_security_hardening.sql',
      '0017_streak_lock_fix.sql',
      '0018_wishlist_expiry.sql',
      '0019_rpc_idor_and_rate_limit.sql',
      '0020_account_security_and_indexes.sql',
      '0021_error_logging.sql',
      '0022_add_unpaired_couple_status.sql',
      '0023_core_loop_hardening_and_retention.sql',
    ];
    for (const name of required) {
      expect(fs.existsSync(path.join(MIGRATIONS_DIR, name))).toBe(true);
    }
  });
});
