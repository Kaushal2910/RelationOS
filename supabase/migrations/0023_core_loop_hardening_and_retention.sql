-- RelationshipOS — Migration 0023: Core-loop hardening + unpair retention
-- ---------------------------------------------------------------------------
-- Depends on 0022, which committed the 'unpaired' enum value in its own
-- transaction (PostgreSQL refuses to use a new enum value in the transaction
-- that added it — SQLSTATE 55P04).
--
-- Sections:
--   A. Daily snap core loop — 24h expiry, explicit consumption, couple-local
--      streaks, no direct client UPDATE of view counters.
--   B. Unpair retention      — 30-day soft-delete window, re-pair restore,
--      private rows survive, purge RPCs, one active couple per user.
--   C. RPC consolidation     — drop the broken sign_media_urls() RPC, add
--      record_swipe()/create_invite_code(), make the calendar seek solo-aware,
--      harden get_deck_for_user() with paging + proximity ordering.
--   D. Legal consent         — birth_date + terms/privacy acceptance + 18+.
--   E. Defense in depth      — status CHECKs, storage bucket caps, realtime
--      publication, hot-path indexes, places.external_ref uniqueness.
--   F. Grant lockdown        — every new RPC revoked from public/anon.
-- ---------------------------------------------------------------------------

-- ═══════════════════════════════════════════════════════════════════════════
-- A. DAILY SNAP CORE LOOP
-- ═══════════════════════════════════════════════════════════════════════════

-- A1. 24-hour expiry + an explicit consumption timestamp.
-- consumed_at (not deleted_at) is the single source of truth for "used up":
-- a viewed snap stays in the sender's history and opening a snap can never
-- break the couple's streak.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'daily_snaps'
       and column_name = 'expires_at'
  ) then
    alter table public.daily_snaps
      add column expires_at timestamptz not null default (now() + interval '24 hours');
    -- Backfill from creation time, not from the ALTER timestamp.
    update public.daily_snaps
       set expires_at = coalesce(created_at, now()) + interval '24 hours';
  end if;
end $$;

alter table public.daily_snaps add column if not exists consumed_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.daily_snaps'::regclass
       and conname = 'daily_snaps_view_mode_check'
  ) then
    alter table public.daily_snaps
      add constraint daily_snaps_view_mode_check check (view_mode in ('once', 'twice'));
  end if;
end $$;

create index if not exists daily_snaps_expiry_idx
  on public.daily_snaps (expires_at)
  where deleted_at is null;

-- A2. Per-couple timezone. A streak is a local-day concept: "both of you
-- snapped today" has to mean today where the couple lives, not UTC.
alter table public.couples
  add column if not exists timezone text not null default 'Asia/Kolkata';

create or replace function public.validate_couple_timezone()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.timezone is null
     or not exists (select 1 from pg_timezone_names tz where tz.name = new.timezone) then
    raise exception 'invalid_timezone: %', coalesce(new.timezone, 'null');
  end if;
  return new;
end $$;

drop trigger if exists couples_timezone_valid on public.couples;
create trigger couples_timezone_valid
  before insert or update of timezone on public.couples
  for each row execute function public.validate_couple_timezone();

-- A3. Streak: timezone-aware and immune to consumption.
create or replace function public.update_couple_streak()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tz        text;
  v_today     date;
  v_yesterday date;
  v_senders   int;
  v_streak    int;
  v_last      date;
begin
  select c.timezone into v_tz from public.couples c where c.id = new.couple_id;
  v_tz := coalesce(nullif(v_tz, ''), 'Asia/Kolkata');

  v_today     := (now() at time zone v_tz)::date;
  v_yesterday := v_today - 1;

  -- Only live snaps count. consumed_at is ignored on purpose: opening a snap
  -- must never remove it from today's streak.
  select count(distinct ds.sender_id)
    into v_senders
    from public.daily_snaps ds
   where ds.couple_id = new.couple_id
     and ds.deleted_at is null
     and (ds.created_at at time zone v_tz)::date = v_today;

  if v_senders < 2 then
    return new;
  end if;

  select c.streak_count, c.last_streak_date
    into v_streak, v_last
    from public.couples c
   where c.id = new.couple_id;

  if v_last is null or v_last < v_yesterday then
    update public.couples
       set streak_count = 1, last_streak_date = v_today
     where id = new.couple_id;
  elsif v_last = v_yesterday then
    update public.couples
       set streak_count = v_streak + 1, last_streak_date = v_today
     where id = new.couple_id;
  end if;
  -- v_last = v_today → both already snapped today, nothing to add.

  return new;
end $$;

-- A4. view_daily_snap() now reports the new counter + whether the snap is
-- spent, so the client never has to guess. The old boolean return type cannot
-- be replaced in place — drop first.
drop function if exists public.view_daily_snap(uuid);

create function public.view_daily_snap(p_snap_id uuid)
returns table (views_count int, consumed boolean, media_path text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid      uuid := auth.uid();
  v_row      public.daily_snaps;
  v_limit    int;
  v_count    int;
  v_consumed boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- Row lock: two devices opening the same snap must not both win the last view.
  select * into v_row from public.daily_snaps where id = p_snap_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_row.couple_id is distinct from public.current_couple_id() then
    raise exception 'not_authorized';
  end if;

  -- The sender may always re-read their own snap; it never consumes a view.
  if v_row.sender_id = v_uid then
    views_count := v_row.views_count;
    consumed    := v_row.consumed_at is not null;
    media_path  := v_row.media_path;
    return next;
    return;
  end if;

  if v_row.deleted_at is not null then
    raise exception 'not_found';
  end if;
  if v_row.expires_at <= now() then
    raise exception 'expired';
  end if;
  if v_row.consumed_at is not null then
    raise exception 'already_viewed';
  end if;

  v_limit    := case when v_row.view_mode = 'twice' then 2 else 1 end;
  v_count    := v_row.views_count + 1;
  v_consumed := v_count >= v_limit;

  update public.daily_snaps
     set views_count = v_count,
         consumed_at = case when v_consumed then now() else consumed_at end
   where id = p_snap_id;

  views_count := v_count;
  consumed    := v_consumed;
  media_path  := v_row.media_path;
  return next;
end $$;

-- A5. No direct client UPDATE of a snap any more. 0020 allowed a sender to
-- update their own rows, which let a client clear consumed_at and resurrect a
-- spent snap; the counter now lives entirely inside view_daily_snap().
drop policy if exists "daily_snaps update own rows" on public.daily_snaps;

-- ═══════════════════════════════════════════════════════════════════════════
-- B. UNPAIR RETENTION (30 days, restore on re-pair)
-- ═══════════════════════════════════════════════════════════════════════════

-- B1. Retention bookkeeping on the couple row.
alter table public.couples add column if not exists unpaired_at timestamptz;
alter table public.couples add column if not exists purge_after timestamptz;

create index if not exists couples_purge_after_idx
  on public.couples (purge_after)
  where purge_after is not null;

-- B2. The 0011 unpair trigger must not clobber an archived couple: it used to
-- force every couple back to 'pending' and drop user_b_id, which would erase
-- the pair identity the restore path depends on.
create or replace function public.handle_unpair_cleanup()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old uuid;
begin
  if old.couple_id is not null and new.couple_id is null then
    v_old := old.couple_id;

    -- Nullify the other partner's profile.
    update public.profiles
       set couple_id = null
     where couple_id = v_old
       and id <> old.id;

    -- Only a LIVE couple is reset. An archived ('unpaired') couple keeps both
    -- member ids and purge_after so the pair can be recognised and restored
    -- when they re-pair inside the 30-day window (see redeem_invite_code).
    update public.couples
       set user_b_id  = null,
           status     = 'pending',
           paired_at  = null,
           updated_at = now()
     where id = v_old
       and status = 'active';
  end if;
  return new;
end $$;

drop trigger if exists on_profile_unpair on public.profiles;
create trigger on_profile_unpair
  after update of couple_id on public.profiles
  for each row
  when (old.couple_id is not null and new.couple_id is null)
  execute function public.handle_unpair_cleanup();

-- B3. unpair_me(): archive the couple, soft-delete only SHARED rows, unlink
-- both profiles. Private (couple_id IS NULL) rows are never touched, and rows
-- that were already deleted get a different deleted_at, so the restore below
-- can tell "deleted by the unpair" apart from "deleted by the user".
create or replace function public.unpair_me()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_couple  uuid;
  v_partner uuid;
  v_now     timestamptz := now();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select p.couple_id into v_couple from public.profiles p where p.id = v_uid;
  if v_couple is null then
    return;
  end if;

  select case when c.user_a_id = v_uid then c.user_b_id else c.user_a_id end
    into v_partner
    from public.couples c
   where c.id = v_couple;

  update public.couples
     set status      = 'unpaired',
         unpaired_at = v_now,
         purge_after = v_now + interval '30 days',
         updated_at  = v_now
   where id = v_couple;

  update public.memories
     set deleted_at = v_now
   where couple_id = v_couple
     and deleted_at is null;

  update public.calendar_items
     set deleted_at = v_now
   where couple_id = v_couple
     and deleted_at is null;

  update public.daily_snaps
     set deleted_at = v_now
   where couple_id = v_couple
     and deleted_at is null;

  -- The trigger above sees status = 'unpaired' and leaves the archive intact.
  update public.profiles
     set couple_id = null
   where id in (v_uid, v_partner);
end $$;

-- B4. redeem_invite_code(): transaction-safe brute-force posture (see the
-- NOTE below), single-use codes, and restore of the previous unpair inside the
-- retention window.
create or replace function public.redeem_invite_code(p_code text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid      uuid := auth.uid();
  v_code     public.invite_codes;
  v_couple   public.couples;
  v_archived public.couples;
  v_now      timestamptz := now();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- NOTE on brute force: an attempt that fails rolls back its whole PostgREST
  -- transaction, so a failure ledger CANNOT be persisted here (0019's
  -- redeem_attempts table never recorded a single row — verified live). The
  -- controls that do work are all transaction-safe: authenticated callers
  -- only, 6 chars from a 31-symbol alphabet (≈887M codes), a 15-minute
  -- expiry, single use, and a per-user MINT limit in create_invite_code().
  if exists (select 1 from public.profiles where id = v_uid and couple_id is not null) then
    raise exception 'already_paired';
  end if;

  select * into v_code from public.invite_codes where code = upper(trim(p_code));
  if not found then
    raise exception 'invalid';
  end if;
  if v_code.created_by = v_uid then
    raise exception 'self_code';
  end if;
  if v_code.used_at is not null then
    raise exception 'already_used';
  end if;
  if v_code.expires_at < v_now then
    raise exception 'expired';
  end if;

  select * into v_couple from public.couples where id = v_code.couple_id;
  if not found then
    raise exception 'invalid';
  end if;
  if v_couple.status <> 'pending' then
    raise exception 'already_paired';
  end if;
  if v_couple.user_a_id = v_uid then
    raise exception 'self_code';
  end if;

  -- Serialize concurrent pairings of the same two users (deterministic lock
  -- order ⇒ no deadlock). Both profiles are then re-checked under the lock so
  -- a parallel redemption cannot pair either of them twice.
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

  -- Re-pair inside the retention window → restore whatever the unpair
  -- soft-deleted, and stop the archive from being purged.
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

    -- Restored content ⇒ the archive is no longer scheduled for deletion.
    update public.couples set purge_after = null, updated_at = v_now where id = v_archived.id;
  end if;

  return v_couple.id;
end $$;

-- Dead control removal: the 0019 failed-attempt ledger could never record
-- anything (a raising function rolls its transaction back), so keeping it only
-- advertises protection that does not exist.
drop table if exists public.redeem_attempts;

-- B5. Purge RPCs. They return the storage objects the caller (a service-role
-- job or Edge Function) must delete from the buckets afterwards.
create or replace function public.purge_expired_daily_snaps()
returns table (bucket text, media_path text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with purged as (
    delete from public.daily_snaps ds
     where ds.expires_at <= now()
        or ds.consumed_at is not null
    returning ds.media_path
  )
  select 'daily-snaps'::text, p.media_path from purged p;
end $$;

create or replace function public.purge_expired_unpaired_couples()
returns table (bucket text, media_path text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_doomed uuid[];
begin
  select array_agg(c.id)
    into v_doomed
    from public.couples c
   where c.status = 'unpaired'
     and c.purge_after is not null
     and c.purge_after <= now();

  if v_doomed is null then
    return;
  end if;

  return query
  select 'memory-media'::text, mm.url
    from public.memory_media mm
    join public.memories m on m.id = mm.memory_id
   where m.couple_id = any (v_doomed)
  union all
  select 'daily-snaps'::text, ds.media_path
    from public.daily_snaps ds
   where ds.couple_id = any (v_doomed);

  -- FKs cascade memories, memory_media, calendar_items, wishlist and snaps.
  delete from public.couples where id = any (v_doomed);
end $$;

-- B6. One active couple per user, enforced across BOTH member columns.
create or replace function public.enforce_single_active_couple()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status <> 'active' then
    return new;
  end if;

  if exists (
    select 1 from public.couples c
     where c.id <> new.id
       and c.status = 'active'
       and (
         c.user_a_id in (new.user_a_id, new.user_b_id)
         or (c.user_b_id is not null and c.user_b_id in (new.user_a_id, new.user_b_id))
       )
  ) then
    raise exception 'already_in_active_couple';
  end if;
  return new;
end $$;

drop trigger if exists couples_single_active on public.couples;
create trigger couples_single_active
  before insert or update of status, user_a_id, user_b_id on public.couples
  for each row execute function public.enforce_single_active_couple();

-- B7. invite_codes: reads stay owner-scoped, but a direct INSERT may only
-- target the caller's own PENDING couple (lib/pairing.ts keeps working; a
-- stranger can no longer mint a code for someone else's couple).
-- auth.uid() is wrapped in (select ...) so it is evaluated once per statement
-- instead of once per row.
drop policy if exists "invite_codes own" on public.invite_codes;

drop policy if exists "invite_codes select own" on public.invite_codes;
create policy "invite_codes select own" on public.invite_codes
  for select using (created_by = (select auth.uid()));

drop policy if exists "invite_codes insert own pending couple" on public.invite_codes;
create policy "invite_codes insert own pending couple" on public.invite_codes
  for insert with check (
    created_by = (select auth.uid())
    and exists (
      select 1 from public.couples c
       where c.id = couple_id
         and c.user_a_id = (select auth.uid())
         and c.status = 'pending'
    )
  );

drop policy if exists "invite_codes update own" on public.invite_codes;
create policy "invite_codes update own" on public.invite_codes
  for update using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

drop policy if exists "invite_codes delete own" on public.invite_codes;
create policy "invite_codes delete own" on public.invite_codes
  for delete using (created_by = (select auth.uid()));

-- ═══════════════════════════════════════════════════════════════════════════
-- C. RPC CONSOLIDATION
-- ═══════════════════════════════════════════════════════════════════════════

-- C1. sign_media_urls() is dropped. It called storage.create_signed_urls(),
-- which does not exist (PostgreSQL 42883) — the RPC could never succeed and
-- only ever fell back to per-path signing. Supabase Storage already exposes
-- createSignedUrls(paths, ttl) natively with RLS enforced per object.
drop function if exists public.sign_media_urls(text[]);

-- C2. record_swipe(): the only supported way to record a swipe. Idempotent on
-- (user_id, place_id) and reports a mutual match in the same round trip. The
-- 0015 handle_swipe_match() trigger still owns the wishlist writes, so this
-- composes with it instead of duplicating it.
create or replace function public.record_swipe(
  p_place_id uuid,
  p_decision public.swipe_decision
)
returns table (matched boolean, place_id uuid)
language plpgsql security definer set search_path = public, pg_temp as $$
-- The OUT columns below are named after real columns, so the ON CONFLICT target
-- would be ambiguous; resolve identifiers as columns (all reads are qualified).
#variable_conflict use_column
declare
  v_uid    uuid := auth.uid();
  v_couple uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_place_id is null then
    raise exception 'invalid_place';
  end if;

  if not exists (
    select 1 from public.places pl where pl.id = p_place_id and pl.is_active
  ) then
    raise exception 'invalid_place';
  end if;

  -- Offline replays and double taps are a no-op, not an error.
  insert into public.swipes (user_id, place_id, decision)
  values (v_uid, p_place_id, p_decision)
  on conflict (user_id, place_id) do nothing;

  v_couple := public.current_couple_id();

  matched := p_decision = 'like'
    and v_couple is not null
    and exists (
      select 1 from public.wishlist w
       where w.couple_id = v_couple
         and w.place_id = p_place_id
    );
  place_id := p_place_id;
  return next;
end $$;

-- C3. create_invite_code(): server-side code minting. Reuses the caller's live
-- pending couple, retires stale attempts, and expires the code in 15 minutes.
create or replace function public.create_invite_code()
returns table (code text, couple_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid      uuid := auth.uid();
  v_couple   uuid;
  v_code     text;
  v_expires  timestamptz;
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_try      int := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.couple_id is not null) then
    raise exception 'already_paired';
  end if;

  -- Mint limit: at most 10 codes per rolling hour. Unlike a failed-redeem
  -- ledger this write always commits (the call itself succeeds), so the cap
  -- genuinely holds.
  if (
    select count(*)
      from public.invite_codes ic
     where ic.created_by = v_uid
       and ic.created_at > now() - interval '1 hour'
  ) >= 10 then
    raise exception 'rate_limited';
  end if;

  -- Abandoned invites: drop the pending couple (and its codes) after 15 min.
  delete from public.couples c
   where c.status = 'pending'
     and c.user_a_id = v_uid
     and c.user_b_id is null
     and c.created_at < now() - interval '15 minutes';

  select c.id
    into v_couple
    from public.couples c
   where c.status = 'pending'
     and c.user_a_id = v_uid
     and c.user_b_id is null
   order by c.created_at desc
   limit 1;

  if v_couple is null then
    insert into public.couples (user_a_id) values (v_uid) returning id into v_couple;
  end if;

  v_expires := now() + interval '15 minutes';

  loop
    v_try := v_try + 1;
    -- 31-char unambiguous alphabet (no 0/O/1/I/L), 6 chars ≈ 887M codes.
    select string_agg(
             substr(v_alphabet, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % 31), 1),
             ''
           )
      into v_code
      from generate_series(1, 6);

    begin
      insert into public.invite_codes (code, couple_id, created_by, expires_at)
      values (v_code, v_couple, v_uid, v_expires);
      exit;
    exception when unique_violation then
      if v_try >= 5 then
        raise;
      end if;
    end;
  end loop;

  -- One live code per couple: retire the older unused ones.
  update public.invite_codes ic
     set expires_at = least(ic.expires_at, now())
   where ic.couple_id = v_couple
     and ic.used_at is null
     and ic.code <> v_code;

  code       := v_code;
  couple_id  := v_couple;
  expires_at := v_expires;
  return next;
end $$;

-- C4. get_unlogged_past_calendar_item(): scope is derived from the caller, not
-- trusted from the argument. Works paired (couple rows) and solo (personal
-- rows where couple_id is null), so the "log this memory" nudge fires for
-- solo planning too.
drop function if exists public.get_unlogged_past_calendar_item(uuid);

create function public.get_unlogged_past_calendar_item(p_couple_id uuid default null)
returns setof public.calendar_items
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid    uuid := auth.uid();
  v_couple uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  v_couple := public.current_couple_id();

  if p_couple_id is not null and p_couple_id is distinct from v_couple then
    raise exception 'not_authorized';
  end if;

  return query
    select ci.*
      from public.calendar_items ci
     where ci.starts_at < now()
       and ci.deleted_at is null
       and ci.status = 'planned'
       and (
         (v_couple is not null and ci.couple_id = coalesce(p_couple_id, v_couple))
         or (
           v_couple is null
           and p_couple_id is null
           and ci.couple_id is null
           and ci.created_by = v_uid
         )
       )
       and not exists (
         select 1 from public.memories m
          where m.deleted_at is null
            and m.couple_id is not distinct from ci.couple_id
            and (ci.couple_id is not null or m.created_by = v_uid)
            and (
              m.calendar_item_id = ci.id
              or (
                ci.place_id is not null
                and m.place_id = ci.place_id
                and m.memory_date = ci.starts_at::date
              )
            )
       )
     order by ci.starts_at desc
     limit 1;
end $$;

-- C5. get_deck_for_user(): adds proximity ordering and paging, and falls back
-- to the caller's own city so the deck is never a global firehose.
drop function if exists public.get_deck_for_user(uuid, text, text[], int);

create function public.get_deck_for_user(
  p_user_id     uuid,
  p_city        text             default null,
  p_moods       text[]           default null,
  p_price_level int              default null,
  p_lat         double precision default null,
  p_lng         double precision default null,
  p_limit       int              default 20,
  p_offset      int              default 0
)
returns setof public.places
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid    uuid := auth.uid();
  v_city   text := nullif(trim(p_city), '');
  v_limit  int  := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset int  := greatest(coalesce(p_offset, 0), 0);
  v_geo    boolean := p_lat is not null and p_lng is not null;
begin
  if p_user_id is distinct from v_uid then
    raise exception 'not_authorized';
  end if;

  if v_city is null then
    select nullif(trim(p.city), '')
      into v_city
      from public.profiles p
     where p.id = v_uid;
  end if;

  return query
    select pl.*
      from public.places pl
     where pl.is_active
       and not exists (
         select 1 from public.swipes s
          where s.user_id = p_user_id
            and s.place_id = pl.id
       )
       and (v_city is null or pl.city = v_city)
       and (p_moods is null or pl.moods && p_moods::public.mood_tag[])
       and (p_price_level is null or pl.price_level <= p_price_level)
     order by
       case
         when v_geo and pl.lat is not null and pl.lng is not null then 0
         else 1
       end,
       case
         when v_geo and pl.lat is not null and pl.lng is not null then
           6371 * acos(
             least(
               1.0,
               greatest(
                 -1.0,
                 sin(radians(p_lat)) * sin(radians(pl.lat))
                 + cos(radians(p_lat)) * cos(radians(pl.lat))
                   * cos(radians(pl.lng - p_lng))
               )
             )
           )
       end asc nulls last,
       pl.created_at desc,
       pl.id
     limit v_limit
    offset v_offset;
end $$;

-- C6. Wishlist expiry moves to the read path. expire_old_wishlist() deleted
-- rows on every feed read (write amplification + a client-callable DELETE of
-- other users' rows); the feed now filters by age and the sweeper is service
-- role only.
revoke execute on function public.expire_old_wishlist() from public, anon, authenticated;
grant execute on function public.expire_old_wishlist() to service_role;

create or replace function public.get_wishlist_for_user(p_user_id uuid)
returns table (
  id         uuid,
  place_id   uuid,
  both_liked boolean,
  liked_at   timestamptz,
  place      jsonb
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_couple uuid;
begin
  if p_user_id is distinct from auth.uid() then
    raise exception 'not_authorized';
  end if;

  select p.couple_id into v_couple from public.profiles p where p.id = p_user_id;

  -- 14-day shelf life enforced on read; expired rows are swept by the
  -- service-role job, never by the client.
  return query
  select y.id, y.place_id, y.both_liked, y.liked_at, to_jsonb(pl.*) as place
  from (
    select distinct on (x.place_id) x.id, x.place_id, x.both_liked, x.liked_at
    from (
      -- Mutual matches (couple rows)
      select w.id, w.place_id, true as both_liked, w.both_liked_at as liked_at
      from public.wishlist w
      where v_couple is not null
        and w.couple_id = v_couple
        and w.both_liked_at >= now() - interval '14 days'
      union all
      -- My personal likes that aren't already a couple match
      select w.id, w.place_id, false, w.both_liked_at
      from public.wishlist w
      where w.created_by = p_user_id
        and w.couple_id is null
        and w.both_liked_at >= now() - interval '14 days'
        and not (
          v_couple is not null
          and exists (
            select 1 from public.wishlist c2
             where c2.couple_id = v_couple and c2.place_id = w.place_id
          )
        )
    ) x
    order by x.place_id, x.both_liked desc
  ) y
  join public.places pl on pl.id = y.place_id
  order by y.both_liked desc, y.liked_at desc;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- D. LEGAL CONSENT + AGE GATE
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.profiles add column if not exists birth_date date;
alter table public.profiles add column if not exists age_verified_at timestamptz;
alter table public.profiles add column if not exists terms_accepted_at timestamptz;
alter table public.profiles add column if not exists privacy_accepted_at timestamptz;

-- 18+ is a database invariant, not a UI convention: a client that writes a
-- birth_date in the last 18 years is rejected outright.
create or replace function public.enforce_adult_profile()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.birth_date is not null then
    if new.birth_date > (current_date - interval '18 years')::date then
      raise exception 'underage';
    end if;
    if new.age_verified_at is null then
      new.age_verified_at := now();
    end if;
  end if;
  return new;
end $$;

drop trigger if exists profiles_adult_only on public.profiles;
create trigger profiles_adult_only
  before insert or update of birth_date on public.profiles
  for each row execute function public.enforce_adult_profile();

-- ═══════════════════════════════════════════════════════════════════════════
-- E. DEFENSE IN DEPTH
-- ═══════════════════════════════════════════════════════════════════════════

-- E1. Status CHECKs. calendar_items.status is already an enum, so the CHECK
-- is deliberately redundant: it keeps the invariant if that column is ever
-- migrated to text.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.calendar_items'::regclass
       and conname = 'calendar_items_status_check'
  ) then
    alter table public.calendar_items
      add constraint calendar_items_status_check
      check (status::text in ('planned', 'done', 'cancelled'));
  end if;
end $$;

-- E2. Storage caps. Bucket-level limits are the last line of defence once a
-- client is compromised — RLS cannot bound upload size.
update storage.buckets
   set file_size_limit   = 10485760,
       allowed_mime_types = array[
         'image/jpeg',
         'image/png',
         'image/webp',
         'image/heic',
         'image/heif'
       ]
 where id in ('memory-media', 'daily-snaps', 'avatars');

-- E3. Realtime: publish the rows the core loop reacts to. REPLICA IDENTITY
-- FULL is required for filtered subscriptions (couple_id=eq....) to deliver
-- DELETE/UPDATE payloads.
do $$
begin
  alter publication supabase_realtime add table public.calendar_items;
exception when others then null; end $$;

do $$
begin
  alter publication supabase_realtime add table public.daily_snaps;
exception when others then null; end $$;

alter table public.calendar_items replica identity full;
alter table public.daily_snaps replica identity full;
alter table public.wishlist replica identity full;

-- E4. The calendar seek probes memories by calendar_item_id; no index covers
-- that today. (couple_id/created_at indexes for snaps, memories and calendar
-- items already exist from 0006/0008.)
create index if not exists memories_calendar_item_idx
  on public.memories (calendar_item_id)
  where calendar_item_id is not null;

-- E5. places.external_ref: keep the catalog deduplicable. The column already
-- exists (0001); this backfills a stable slug for legacy rows and makes it
-- unique without breaking the idempotent seed (NULL refs stay allowed).
alter table public.places add column if not exists external_ref text;

update public.places p
   set external_ref = b.slug
  from (
    select id,
           nullif(
             btrim(
               lower(
                 regexp_replace(
                   coalesce(city, '') || '-' || coalesce(name, ''),
                   '[^a-zA-Z0-9]+',
                   '-',
                   'g'
                 )
               ),
               '-'
             ),
             ''
           ) as slug
      from public.places
     where external_ref is null
  ) b
 where p.id = b.id
   and p.external_ref is null;

-- Collapse same name+city duplicates with a stable suffix before the unique
-- index is built, so a legacy seed with repeated places still migrates.
with ranked as (
  select id,
         external_ref,
         row_number() over (
           partition by external_ref
           order by created_at nulls last, id
         ) as rn
    from public.places
   where external_ref is not null
)
update public.places p
   set external_ref = p.external_ref || '-' || ranked.rn
  from ranked
 where p.id = ranked.id
   and ranked.rn > 1;

create unique index if not exists places_external_ref_key
  on public.places (external_ref)
  where external_ref is not null;

-- ═══════════════════════════════════════════════════════════════════════════
-- F. GRANT LOCKDOWN
-- ═══════════════════════════════════════════════════════════════════════════

-- New/replaced functions default to PUBLIC execute. Revoke everything, then
-- grant the minimum role each one needs.
revoke execute on function public.view_daily_snap(uuid) from public, anon;
grant execute on function public.view_daily_snap(uuid) to authenticated, service_role;

revoke execute on function public.record_swipe(uuid, public.swipe_decision) from public, anon;
grant execute on function public.record_swipe(uuid, public.swipe_decision) to authenticated, service_role;

revoke execute on function public.create_invite_code() from public, anon;
grant execute on function public.create_invite_code() to authenticated, service_role;

revoke execute on function public.get_unlogged_past_calendar_item(uuid) from public, anon;
grant execute on function public.get_unlogged_past_calendar_item(uuid) to authenticated, service_role;

revoke execute on function public.get_deck_for_user(
  uuid, text, text[], int, double precision, double precision, int, int
) from public, anon;
grant execute on function public.get_deck_for_user(
  uuid, text, text[], int, double precision, double precision, int, int
) to authenticated, service_role;

-- Purging rewrites other users' data: service role only, never the app.
revoke execute on function public.purge_expired_daily_snaps() from public, anon, authenticated;
grant execute on function public.purge_expired_daily_snaps() to service_role;

revoke execute on function public.purge_expired_unpaired_couples() from public, anon, authenticated;
grant execute on function public.purge_expired_unpaired_couples() to service_role;

-- Trigger helpers are not RPCs; make that explicit.
revoke execute on function public.validate_couple_timezone() from public, anon, authenticated;
revoke execute on function public.enforce_single_active_couple() from public, anon, authenticated;
revoke execute on function public.enforce_adult_profile() from public, anon, authenticated;
