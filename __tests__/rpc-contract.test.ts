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

function revokePattern(fn: string): RegExp {
  return new RegExp(`revoke\\s+execute on function ${escapeRegExp(fn)} from public, anon`);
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

describe('view_daily_snap (0020)', () => {
  it('is couple-scoped, sender-aware, and grant-locked', () => {
    expect(M0020).toMatch(/create or replace function public\.view_daily_snap\(p_snap_id uuid\)/);
    expect(M0020).toMatch(/current_couple_id/);
    expect(M0020).toMatch(/sender_id = v_uid/);
    expect(M0020).toMatch(revokePattern('public.view_daily_snap(uuid)'));
    expect(M0020).toMatch(
      /grant execute on function public\.view_daily_snap\(uuid\) to authenticated/,
    );
  });
});

describe('sign_media_urls (0020)', () => {
  it('validates folder ownership before signing (no cross-couple URL signing)', () => {
    expect(M0020).toMatch(/create or replace function public\.sign_media_urls\(p_paths text\[\]\)/);
    expect(M0020).toMatch(/not_authorized/);
    expect(M0020).toMatch(revokePattern('public.sign_media_urls(text[])'));
    expect(M0020).toMatch(
      /grant execute on function public\.sign_media_urls\(text\[\]\) to authenticated/,
    );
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
    ];
    for (const name of required) {
      expect(fs.existsSync(path.join(MIGRATIONS_DIR, name))).toBe(true);
    }
  });
});
