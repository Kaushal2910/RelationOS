-- 0027_content_reports_and_blocks.sql
-- ---------------------------------------------------------------------------
-- App Store Review Guideline 1.2 / Google Play UGC policy: an app whose users
-- can publish content to each other must offer (a) in-app reporting, (b) in-app
-- blocking, and (c) a moderation channel that acts on reports quickly.
--
-- Scope:
--   A. content_reports — one row per report. Reporter-scoped RLS: you can file
--      a report and read your own; nobody can read, edit or delete anyone
--      else's, and only the service role (moderation) sees the queue.
--   B. user_blocks    — directional block list, owner-scoped RLS.
--   C. block_partner_and_unpair() — one tap: block + (optional) report +
--      unpair, with the 30-day soft-delete retention from 0011/0020 intact.
--   D. redeem_invite_code() v3 — a block in EITHER direction vetoes pairing.
--   E. Grant lockdown, same convention as 0019/0020/0024/0026.
--
-- IDEMPOTENT: `if not exists` / `create or replace` / `drop policy if exists`,
-- so a re-run (or `db reset`) is safe.
--
-- Depends on: 0002/0003 (profiles, couples), 0011 (unpair trigger), 0020
-- (unpair_me), 0024 (redeem_invite_code baseline + attempt ledger).
-- ---------------------------------------------------------------------------

-- ═══════════════════════════════════════════════════════════════════════════
-- A. content_reports
-- ═══════════════════════════════════════════════════════════════════════════
-- target_id is intentionally NOT a foreign key: one column points at a place, a
-- memory, a daily snap or a user, and a report must outlive the row it reports
-- (deleting the offending memory must not erase the audit trail).
create table if not exists public.content_reports (
  id          uuid primary key default gen_random_uuid(),
  -- Defaulted server-side so a client cannot file a report as someone else;
  -- the RLS with-check below enforces the same thing.
  reporter_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  target_type text not null check (target_type in ('place', 'memory', 'daily_snap', 'user')),
  target_id   uuid not null,
  reason      text not null check (
    reason in ('inappropriate', 'harassment', 'spam', 'inaccurate', 'privacy', 'other')
  ),
  details     text check (details is null or char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'reviewed', 'resolved')),
  created_at  timestamptz not null default now()
);

-- "my reports, newest first" (the only client query) and "the moderation queue".
create index if not exists content_reports_reporter_time_idx
  on public.content_reports (reporter_id, created_at desc);
create index if not exists content_reports_status_time_idx
  on public.content_reports (status, created_at desc);

alter table public.content_reports enable row level security;

drop policy if exists "content_reports read own" on public.content_reports;
create policy "content_reports read own" on public.content_reports
  for select using (reporter_id = auth.uid());

-- Reports are always filed as 'open': triaging is a service-role action, so the
-- client cannot pre-mark its own report 'reviewed' and dodge moderation.
drop policy if exists "content_reports insert own" on public.content_reports;
create policy "content_reports insert own" on public.content_reports
  for insert with check (reporter_id = auth.uid() and status = 'open');

-- No UPDATE / DELETE policy on purpose: a report is an immutable statement.

-- ═══════════════════════════════════════════════════════════════════════════
-- B. user_blocks
-- ═══════════════════════════════════════════════════════════════════════════
-- Blocks are DIRECTIONAL rows (blocker -> blocked) so the pairing check can ask
-- "did either of these two people block the other?" with one predicate.
create table if not exists public.user_blocks (
  -- Defaulted server-side (same reasoning as content_reports.reporter_id): the
  -- client sends only WHO it blocks, never WHO is blocking.
  blocker_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_no_self_block check (blocker_id <> blocked_id)
);

-- Re-run of a DB that already had this table before the default was added.
alter table public.user_blocks alter column blocker_id set default auth.uid();

-- The PK covers "who did I block"; the pairing veto also looks the other way.
create index if not exists user_blocks_blocked_idx on public.user_blocks (blocked_id);

alter table public.user_blocks enable row level security;

drop policy if exists "user_blocks read own" on public.user_blocks;
create policy "user_blocks read own" on public.user_blocks
  for select using (blocker_id = auth.uid());

drop policy if exists "user_blocks insert own" on public.user_blocks;
create policy "user_blocks insert own" on public.user_blocks
  for insert with check (blocker_id = auth.uid());

drop policy if exists "user_blocks delete own" on public.user_blocks;
create policy "user_blocks delete own" on public.user_blocks
  for delete using (blocker_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════════
-- C. block_partner_and_unpair()
-- ═══════════════════════════════════════════════════════════════════════════
-- One call for the "Report & Block partner" sheet: record the block, optionally
-- file the report, then unpair. unpair_me() keeps the 0011 semantics (shared
-- memories/calendar items are soft-deleted with a 30-day purge window, personal
-- memories untouched), so blocking is not a second, weaker unpair path.
create or replace function public.block_partner_and_unpair(
  p_reason text default null,
  p_details text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_couple  uuid;
  v_partner uuid;
  v_details text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- Validate before touching any row: a bad payload must not half-apply.
  if p_reason is not null
     and p_reason not in ('inappropriate', 'harassment', 'spam', 'inaccurate', 'privacy', 'other')
  then
    raise exception 'invalid_reason: %', p_reason;
  end if;

  v_details := nullif(btrim(coalesce(p_details, '')), '');
  if v_details is not null and char_length(v_details) > 500 then
    raise exception 'details_too_long';
  end if;

  -- Resolve the partner from the ACTIVE couple only: an archived couple has
  -- nobody left to block, and blocking an ex-partner is a no-op.
  select p.couple_id into v_couple from public.profiles p where p.id = v_uid;

  if v_couple is not null then
    select case when c.user_a_id = v_uid then c.user_b_id else c.user_a_id end
      into v_partner
      from public.couples c
     where c.id = v_couple
       and c.status = 'active';
  end if;

  if v_partner is null then
    raise exception 'not_paired';
  end if;

  insert into public.user_blocks (blocker_id, blocked_id)
  values (v_uid, v_partner)
  on conflict (blocker_id, blocked_id) do nothing;

  if p_reason is not null then
    insert into public.content_reports (reporter_id, target_type, target_id, reason, details)
    values (v_uid, 'user', v_partner, p_reason, v_details);
  end if;

  perform public.unpair_me();
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- D. redeem_invite_code() v3 — block-aware
-- ═══════════════════════════════════════════════════════════════════════════
-- Same signature and body as 0024; the only change is the veto in section D2.
-- A blocked pair must not be able to re-pair by minting a fresh code, and the
-- check is symmetric because either side may have filed the block.
create or replace function public.redeem_invite_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid      uuid := auth.uid();
  v_code     public.invite_codes;
  v_couple   public.couples;
  v_archived public.couples;
  v_now      timestamptz := now();
  v_recent   int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- Serialize this user's redemptions (advisory lock, not a profile row lock, so
  -- it cannot deadlock with the pair-wise profile lock taken further down).
  perform pg_advisory_xact_lock(hashtextextended('redeem_invite_code:' || v_uid::text, 0));

  -- Rolling window: forget attempts older than 15 minutes, then count the rest.
  delete from public.redeem_attempts
   where user_id = v_uid
     and attempted_at < v_now - interval '15 minutes';

  select count(*) into v_recent
    from public.redeem_attempts
   where user_id = v_uid;

  -- Locked out: do not record further attempts, so the window simply expires.
  if v_recent >= 5 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  if exists (select 1 from public.profiles where id = v_uid and couple_id is not null) then
    raise exception 'already_paired';
  end if;

  select * into v_code from public.invite_codes where code = upper(trim(p_code));
  if not found then
    insert into public.redeem_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if v_code.created_by = v_uid then
    raise exception 'self_code';
  end if;
  if v_code.used_at is not null then
    raise exception 'already_used';
  end if;
  if v_code.expires_at < v_now then
    insert into public.redeem_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  select * into v_couple from public.couples where id = v_code.couple_id;
  if not found then
    insert into public.redeem_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if v_couple.status <> 'pending' then
    raise exception 'already_paired';
  end if;
  if v_couple.user_a_id = v_uid then
    raise exception 'self_code';
  end if;

  -- D2. 0027: a block in EITHER direction vetoes the pairing. Checked before the
  -- profile locks so a blocked attempt never waits on them.
  if exists (
    select 1
      from public.user_blocks b
     where (b.blocker_id = v_uid and b.blocked_id = v_couple.user_a_id)
        or (b.blocker_id = v_couple.user_a_id and b.blocked_id = v_uid)
  ) then
    return jsonb_build_object('ok', false, 'error', 'blocked');
  end if;

  -- Serialize concurrent pairings of the same two users (deterministic lock
  -- order => no deadlock), then re-check both profiles under the lock.
  perform 1
     from public.profiles p
    where p.id in (v_couple.user_a_id, v_uid)
    order by p.id
      for update;

  if exists (
    select 1 from public.profiles
     where id in (v_couple.user_a_id, v_uid)
       and couple_id is not null
  ) then
    raise exception 'already_paired';
  end if;

  update public.couples
     set user_b_id = v_uid, status = 'active', paired_at = v_now, updated_at = v_now
   where id = v_couple.id;

  -- Single use: the code is retired the moment it succeeds.
  update public.invite_codes set used_at = v_now where code = v_code.code;

  update public.profiles
     set couple_id = v_couple.id
   where id in (v_couple.user_a_id, v_uid);

  -- Re-pair inside the retention window: restore what the unpair soft-deleted,
  -- and stop the archive from being purged.
  select * into v_archived
    from public.couples c
   where c.status = 'unpaired'
     and c.purge_after is not null
     and c.purge_after > v_now
     and (
       (c.user_a_id = v_couple.user_a_id and c.user_b_id = v_uid)
       or (c.user_a_id = v_uid and c.user_b_id = v_couple.user_a_id)
     )
   order by c.unpaired_at desc nulls last
   limit 1;

  if found then
    update public.memories
       set deleted_at = null, couple_id = v_couple.id, updated_at = v_now
     where couple_id = v_archived.id
       and deleted_at = v_archived.unpaired_at;

    update public.calendar_items
       set deleted_at = null, couple_id = v_couple.id, updated_at = v_now
     where couple_id = v_archived.id
       and deleted_at = v_archived.unpaired_at;

    update public.couples set purge_after = null, updated_at = v_now where id = v_archived.id;
  end if;

  return jsonb_build_object('ok', true, 'couple_id', v_couple.id);
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- E. GRANT LOCKDOWN
-- ═══════════════════════════════════════════════════════════════════════════
-- Tables: clients get exactly the verbs the policies describe. anon sees
-- nothing (reporting and blocking both require an account).
--
-- `authenticated` is revoked too, not just `public`/`anon`: the stack's default
-- privileges hand every new table ALL verbs (arwdDxt) to authenticated, so
-- without this the REVOKEs below would be no-ops and a client could still run
-- UPDATE/DELETE and silently touch zero rows. Revoking the verb makes the
-- immutability explicit instead of accidental.
revoke all on table public.content_reports from public, anon, authenticated;
revoke all on table public.user_blocks from public, anon, authenticated;

grant select, insert on table public.content_reports to authenticated;
grant select, insert, delete on table public.user_blocks to authenticated;

grant all on table public.content_reports to service_role;
grant all on table public.user_blocks to service_role;

-- Functions: PUBLIC execute is the default, so revoke first.
revoke all on function public.block_partner_and_unpair(text, text) from public, anon;
grant execute on function public.block_partner_and_unpair(text, text) to authenticated, service_role;

revoke all on function public.redeem_invite_code(text) from public, anon;
grant execute on function public.redeem_invite_code(text) to authenticated;
