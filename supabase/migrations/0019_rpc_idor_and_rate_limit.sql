-- RelationshipOS — Migration 0019: RPC authorization + brute-force hardening
-- ---------------------------------------------------------------------------
-- Findings from the pre-launch security review (2026-08-09):
--
-- 1. IDOR — get_deck_for_user(p_user_id)
--    `security definer` RPC that trusted the caller-supplied p_user_id and
--    queried swipes for THAT user. Any authenticated client could pass another
--    user's UUID and read their deck (swipe history leak). It also had no
--    explicit execute grants (default PUBLIC execute).
--    FIX: require p_user_id = auth.uid(), restrict execute to authenticated.
--
-- 2. IDOR — get_unlogged_past_calendar_item(p_couple_id)
--    Same pattern — caller-supplied couple_id with no ownership check and no
--    grants (unused by the current client, still exploitable if called).
--    FIX: require p_couple_id = current_couple_id(), restrict execute.
--
-- 3. Brute force — redeem_invite_code
--    6-char codes from a 31-char alphabet (~887M space) with a 15-minute
--    window; the definer RPC had NO attempt limiting, so an attacker could
--    enumerate codes at full speed via the PostgREST API.
--    FIX: per-user server-side limiter — max 5 attempts per rolling minute.
--
-- 4. Defense in depth — explicitly revoke PUBLIC/anon execute on every
--    security-definer RPC and grant execute to authenticated only.
-- ---------------------------------------------------------------------------

-- ── 1. get_deck_for_user: caller must be the deck owner ──────────────────
create or replace function get_deck_for_user(
  p_user_id   uuid,
  p_city      text   default null,
  p_moods     text[] default null,
  p_price_level int  default null
)
returns setof places
language plpgsql security definer set search_path = public as $$
begin
  if p_user_id is distinct from auth.uid() then
    raise exception 'not_authorized';
  end if;

  return query
    select p.*
    from places p
    where p.is_active = true
      and not exists (
        select 1 from swipes s
        where s.user_id = p_user_id
          and s.place_id = p.id
      )
      and (p_city is null or p.city = p_city)
      and (p_moods is null or p.moods && p_moods::mood_tag[])
      and (p_price_level is null or p.price_level <= p_price_level)
    order by p.created_at desc
    limit 20;
end $$;

-- ── 2. get_unlogged_past_calendar_item: caller must belong to the couple ──
create or replace function get_unlogged_past_calendar_item(p_couple_id uuid)
returns setof calendar_items
language plpgsql security definer set search_path = public as $$
begin
  if p_couple_id is distinct from public.current_couple_id() then
    raise exception 'not_authorized';
  end if;

  return query
    select ci.*
    from calendar_items ci
    where ci.couple_id = p_couple_id
      and ci.starts_at < now()
      and ci.deleted_at is null
      and ci.status = 'planned'
      and not exists (
        select 1 from memories m
        where m.couple_id = p_couple_id
          and m.deleted_at is null
          and (
            m.calendar_item_id = ci.id
            or (m.place_id = ci.place_id and m.memory_date = ci.starts_at::date)
          )
      )
    order by ci.starts_at desc
    limit 1;
end $$;

-- ── 3. redeem_invite_code: per-user brute-force guard ────────────────────
-- Attempt ledger. RLS enabled with NO policies → clients can't read/write it;
-- only the security-definer RPC (which bypasses RLS) touches it.
create table if not exists redeem_attempts (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references profiles(id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists redeem_attempts_user_window_idx
  on redeem_attempts (user_id, attempted_at);
-- Supports the global daily purge below (keeps the ledger from growing forever).
create index if not exists redeem_attempts_purge_idx on redeem_attempts (attempted_at);

alter table redeem_attempts enable row level security;

create or replace function public.redeem_invite_code(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_code   invite_codes;
  v_couple couples;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  -- Brute-force guard: max 5 attempts per rolling minute per user.
  -- Sweep the window first so the count reflects only the last 60s; also
  -- purge rows older than a day globally so the ledger stays bounded.
  delete from redeem_attempts
   where user_id = v_uid
     and attempted_at < now() - interval '1 minute';
  delete from redeem_attempts where attempted_at < now() - interval '1 day';
  if (select count(*) from redeem_attempts where user_id = v_uid) >= 5 then
    raise exception 'rate_limited';
  end if;
  insert into redeem_attempts (user_id) values (v_uid);

  if exists (select 1 from profiles where id = v_uid and couple_id is not null) then
    raise exception 'already_paired';
  end if;

  select * into v_code from invite_codes where code = upper(trim(p_code));
  if not found then raise exception 'invalid'; end if;
  if v_code.used_at is not null then raise exception 'already_used'; end if;
  if v_code.expires_at < now() then raise exception 'expired'; end if;

  select * into v_couple from couples where id = v_code.couple_id;
  if v_couple.status <> 'pending' then raise exception 'already_paired'; end if;
  if v_couple.user_a_id = v_uid then raise exception 'self_code'; end if;

  update couples
     set user_b_id = v_uid, status = 'active', paired_at = now(), updated_at = now()
   where id = v_couple.id;
  update invite_codes set used_at = now() where code = v_code.code;
  update profiles set couple_id = v_couple.id where id in (v_couple.user_a_id, v_uid);

  return v_couple.id;
end;
$$;

-- ── 4. Lock down execute on all security-definer RPCs ────────────────────
-- PostgreSQL defaults to PUBLIC execute on new functions; revoke everywhere
-- and re-grant to the authenticated role only.
revoke execute on function public.redeem_invite_code(text) from public, anon;
grant  execute on function public.redeem_invite_code(text) to authenticated;

revoke execute on function public.current_couple_id() from public, anon;
grant  execute on function public.current_couple_id() to authenticated;

revoke execute on function public.get_deck_for_user(uuid, text, text[], int) from public, anon;
grant  execute on function public.get_deck_for_user(uuid, text, text[], int) to authenticated;

revoke execute on function public.get_unlogged_past_calendar_item(uuid) from public, anon;
grant  execute on function public.get_unlogged_past_calendar_item(uuid) to authenticated;

revoke execute on function public.get_wishlist_for_user(uuid) from public, anon;
grant  execute on function public.get_wishlist_for_user(uuid) to authenticated;

revoke execute on function public.merge_solo_data_on_pair() from public, anon;
grant  execute on function public.merge_solo_data_on_pair() to authenticated;

revoke execute on function public.expire_old_wishlist() from public, anon;
grant  execute on function public.expire_old_wishlist() to authenticated;

-- Server-side tooling (edge functions, jobs) runs as service_role — keep it
-- able to call these definer RPCs, otherwise future edge functions would
-- mysteriously fail with permission denied.
grant execute on function public.redeem_invite_code(text) to service_role;
grant execute on function public.current_couple_id() to service_role;
grant execute on function public.get_deck_for_user(uuid, text, text[], int) to service_role;
grant execute on function public.get_unlogged_past_calendar_item(uuid) to service_role;
grant execute on function public.get_wishlist_for_user(uuid) to service_role;
grant execute on function public.merge_solo_data_on_pair() to service_role;
grant execute on function public.expire_old_wishlist() to service_role;
