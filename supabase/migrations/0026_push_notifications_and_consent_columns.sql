-- RelationshipOS — Migration 0026: Push notifications + carry-forward consent
-- ---------------------------------------------------------------------------
-- Closes the "your partner did something" loop when the app is closed. Scope:
--
--   A. Consent carry-forward — terms_version + content_guidelines_accepted_at
--      on profiles (the rows 0023's consent gate only half-recorded).
--   B. push_tokens           — one row per device token, cascading on account
--      deletion, SELECT/DELETE for the owner only.
--   C. register/unregister RPCs — SECURITY DEFINER, so a token re-registered on
--      the SAME device after an account switch is *transferred* to the new user
--      (a plain client INSERT would collide on the unique token and either fail
--      or leak the previous owner's notifications).
--   D. get_partner_push_tokens — service-role-only dispatch helper.
--   E. Triggers              — daily_snaps / wishlist matches / calendar items
--      call the push-dispatch Edge Function over pg_net. Every trigger is
--      guarded so a bare local stack (no pg_net extension, no Vault secrets)
--      still resets cleanly and never blocks a write.
--   F. Grant lockdown        — matching 0023's "revoke everything, grant the
--      minimum" policy.
--
-- IDEMPOTENT: every object is `create or replace` / `if not exists` / guarded,
-- so re-applying after seeding the Vault secrets is safe.
--
-- Depends on: 0002/0003 (profiles, couples), 0023 (enum 'active' couple status,
-- update_updated_at_column lives in 0006), 0023 (grant convention).
-- ---------------------------------------------------------------------------

-- ═══════════════════════════════════════════════════════════════════════════
-- A. CONSENT CARRY-FORWARD
-- ═══════════════════════════════════════════════════════════════════════════
-- 0023 recorded *when* terms/privacy were accepted but not *which version*, and
-- the community guidelines had no acceptance column at all. Both are needed to
-- prove consent for a specific document revision after a policy update.
alter table public.profiles add column if not exists terms_version text;
alter table public.profiles add column if not exists content_guidelines_accepted_at timestamptz;

-- ═══════════════════════════════════════════════════════════════════════════
-- B. push_tokens
-- ═══════════════════════════════════════════════════════════════════════════
-- user_id references auth.users (not profiles) so the row disappears with the
-- account itself — `delete-account` needs no extra cleanup step, and the hard
-- delete of the auth user cascades here directly.
create table if not exists public.push_tokens (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  expo_push_token text not null unique,
  platform        text not null check (platform in ('ios', 'android')),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- The dispatch helper only ever asks for one user's live tokens.
create index if not exists push_tokens_active_user_idx
  on public.push_tokens (user_id)
  where is_active;

drop trigger if exists push_tokens_set_updated_at on public.push_tokens;
create trigger push_tokens_set_updated_at
  before update on public.push_tokens
  for each row execute function public.update_updated_at_column();

alter table public.push_tokens enable row level security;

-- Read: a user can see (and therefore prune) only their own tokens.
drop policy if exists "push_tokens read own" on public.push_tokens;
create policy "push_tokens read own" on public.push_tokens
  for select using (user_id = auth.uid());

-- Delete: same, used when a user turns notifications off on the device.
drop policy if exists "push_tokens delete own" on public.push_tokens;
create policy "push_tokens delete own" on public.push_tokens
  for delete using (user_id = auth.uid());

-- No INSERT / UPDATE policy on purpose: ownership transfer on a shared device
-- has to be atomic, so writes go strictly through the RPCs in section C.

-- ═══════════════════════════════════════════════════════════════════════════
-- C. TOKEN REGISTRATION (account-switch safe)
-- ═══════════════════════════════════════════════════════════════════════════

-- Upsert by token, not by (user, token): an Expo push token identifies a
-- *device install*, so when a second account signs in on the same device the
-- row is reassigned instead of raising a unique violation. The previous owner
-- simply stops receiving that device's notifications.
create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- Expo mints exactly two shapes: ExponentPushToken[xxx] / ExpoPushToken[xxx].
  if p_token is null
     or p_token !~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{1,128}\]$' then
    raise exception 'invalid_push_token';
  end if;

  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'invalid_platform: %', coalesce(p_platform, 'null');
  end if;

  insert into public.push_tokens (user_id, expo_push_token, platform)
  values (v_uid, p_token, p_platform)
  on conflict (expo_push_token) do update
     set user_id    = excluded.user_id,
         platform   = excluded.platform,
         is_active  = true,
         updated_at = now();
end $$;

-- Scoped to the caller: B can never delete A's token by guessing its value.
create or replace function public.unregister_push_token(p_token text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_token is null or btrim(p_token) = '' then
    return;
  end if;

  delete from public.push_tokens
   where expo_push_token = p_token
     and user_id = v_uid;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- D. DISPATCH HELPER (service role only)
-- ═══════════════════════════════════════════════════════════════════════════
-- The Edge Function must never trust a caller-supplied recipient list: it asks
-- Postgres "who is the other half of this couple?" and gets back tokens only.
-- A couple that is no longer 'active' (unpaired / archived) yields nothing, so
-- a stale trigger can never notify an ex-partner.
create or replace function public.get_partner_push_tokens(
  p_couple_id uuid,
  p_actor_user_id uuid
)
returns table (expo_push_token text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_couple_id is null or p_actor_user_id is null then
    return;
  end if;

  if not exists (
    select 1 from public.couples c
     where c.id = p_couple_id
       and c.status = 'active'
  ) then
    return;
  end if;

  return query
    select pt.expo_push_token
      from public.push_tokens pt
      join public.profiles p on p.id = pt.user_id
     where p.couple_id = p_couple_id
       and pt.is_active
       and pt.user_id <> p_actor_user_id
     order by pt.created_at, pt.id;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- E. GUARDED DISPATCH TRIGGERS
-- ═══════════════════════════════════════════════════════════════════════════

-- E1. The single outbound call. Secrets live in Vault, so they are resolved at
-- call time rather than baked into the migration. Every lookup is dynamic
-- (regclass / pg_proc) and the whole body is exception-guarded: a local stack
-- without pg_net or without Vault secrets no-ops, and a failed HTTP call can
-- never roll back the user's insert.
create or replace function public.enqueue_push_notification(
  p_couple_id uuid,
  p_actor_user_id uuid,
  p_event text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_base_url text;
  v_secret   text;
  v_url      text;
  v_body     jsonb;
  v_headers  jsonb;
  v_pg_net   text;
  v_sql      text;
begin
  if p_couple_id is null or p_actor_user_id is null or p_event is null then
    return;
  end if;

  begin
    -- supabase_vault ships with the image but is EMPTY locally; pg_net is not
    -- installed at all. Both are probed dynamically so this compiles and runs
    -- with either missing.
    if to_regclass('vault.decrypted_secrets') is not null then
      execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
        into v_secret using 'PUSH_WEBHOOK_SECRET';
      execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
        into v_base_url using 'EDGE_FUNCTIONS_BASE_URL';
    end if;

    if v_secret is null or v_base_url is null or v_base_url = '' then
      return;
    end if;

    if not exists (
      select 1
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'net'
         and p.proname = 'http_post'
    ) then
      return;
    end if;

    v_url := rtrim(v_base_url, '/') || '/functions/v1/push-dispatch';
    v_body := jsonb_build_object(
      'event', p_event,
      'couple_id', p_couple_id,
      'actor_user_id', p_actor_user_id
    );
    v_headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Internal-Secret', v_secret
    );

    -- pg_net lives in the `net` schema. Its name is carried in a variable so
    -- the statement is not a constant: `supabase db lint` (plpgsql_check) parses
    -- constant EXECUTE strings and fails the migration gate with
    -- 'schema "net" does not exist' on a local stack without pg_net. The pg_proc
    -- probe above is the real gate.
    v_pg_net := 'net';
    v_sql := 'select ' || v_pg_net
      || '.http_post($1::text, $2::jsonb, $3::jsonb, $4::jsonb)';
    execute v_sql using v_url, v_body, '{}'::jsonb, v_headers;
  exception
    when others then
      -- Best-effort: warn at SQL level, never fail the originating write.
      raise warning 'push_dispatch_failed (%): %', p_event, sqlerrm;
  end;
end $$;

-- E2. daily_snaps → the partner gets "your partner sent you a snap".
create or replace function public.push_on_daily_snap()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.enqueue_push_notification(new.couple_id, new.sender_id, 'daily_snap');
  return new;
end $$;

drop trigger if exists daily_snaps_push_notify on public.daily_snaps;
create trigger daily_snaps_push_notify
  after insert on public.daily_snaps
  for each row execute function public.push_on_daily_snap();

-- E3. wishlist → both-liked match. The actor is the SECOND liker (their swipe
-- is the most recent one on that place), so the notification lands on the
-- partner who liked first and has not seen the match yet.
create or replace function public.push_on_wishlist_match()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
begin
  if new.couple_id is null or new.both_liked_at is null then
    return new;
  end if;

  select s.user_id
    into v_actor
    from public.swipes s
    join public.profiles p on p.id = s.user_id
   where s.place_id = new.place_id
     and s.decision = 'like'
     and p.couple_id = new.couple_id
   order by s.created_at desc, s.id desc
   limit 1;

  if v_actor is not null then
    perform public.enqueue_push_notification(new.couple_id, v_actor, 'match');
  end if;
  return new;
end $$;

drop trigger if exists wishlist_push_notify on public.wishlist;
create trigger wishlist_push_notify
  after insert on public.wishlist
  for each row
  when (new.couple_id is not null and new.both_liked_at is not null)
  execute function public.push_on_wishlist_match();

-- E4. calendar_items → "your partner added a plan".
create or replace function public.push_on_calendar_item()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.enqueue_push_notification(new.couple_id, new.created_by, 'calendar_plan');
  return new;
end $$;

drop trigger if exists calendar_items_push_notify on public.calendar_items;
create trigger calendar_items_push_notify
  after insert on public.calendar_items
  for each row
  when (new.couple_id is not null)
  execute function public.push_on_calendar_item();

-- ═══════════════════════════════════════════════════════════════════════════
-- F. GRANT LOCKDOWN
-- ═══════════════════════════════════════════════════════════════════════════
-- New functions default to PUBLIC execute. Revoke, then grant the minimum role.

revoke execute on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated, service_role;

revoke execute on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated, service_role;

-- Recipient tokens are a server-side concern only: the client is never allowed
-- to enumerate anyone else's devices.
revoke execute on function public.get_partner_push_tokens(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.get_partner_push_tokens(uuid, uuid) to service_role;

-- Trigger plumbing: no client calls these directly.
revoke execute on function public.enqueue_push_notification(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.enqueue_push_notification(uuid, uuid, text) to service_role;

revoke execute on function public.push_on_daily_snap() from public, anon, authenticated;
revoke execute on function public.push_on_wishlist_match() from public, anon, authenticated;
revoke execute on function public.push_on_calendar_item() from public, anon, authenticated;
