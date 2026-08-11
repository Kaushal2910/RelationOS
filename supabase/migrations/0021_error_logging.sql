-- 0021_error_logging.sql
-- Free remote error reporting (2026-08-10).
--
-- The (paid) Sentry integration was removed (STATUS.md §3f). This table is the
-- replacement: lib/logger.ts ships redacted error entries via
-- lib/errorReporting.ts and they land here — plain Postgres on the app's EXISTING
-- Supabase project, so zero new vendor cost and no native rebuild.
--
-- SECURITY POSTURE
--   • RLS ON; the ONLY policy is "authenticated may INSERT rows where user_id =
--     auth.uid()". user_id is forced server-side by the BEFORE-INSERT trigger
--     (whatever the client sends is overwritten) — no spoofing.
--   • No SELECT/UPDATE/DELETE policies: nobody can read error logs through the
--     client API. Logs are inspected in the Dashboard SQL editor (service role
--     bypasses RLS for admin queries / future tooling).
--   • Authenticated-only ⇒ pre-auth crashes stay in the device console (they
--     can't be tied to a user anyway) and the table can't be spammed anonymously.
--   • Per-user rate cap: 50 rows/hour, enforced in the trigger (the client also
--     batches 10 rows per insert with a 10s flush + exponential backoff — this is
--     the server-side backstop against a crashing device).
--   • Row-size bounds via the trigger (msg 500 / stack 4000 / platform 20 /
--     version 40 chars) keep the table compact.
--   • user_id cascades with the auth user — delete_account() hard-deletes auth
--     users (0020), so their error rows go too.

create table public.error_logs (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid not null references auth.users (id) on delete cascade,
  level text not null default 'error'
    check (level in ('debug', 'info', 'warn', 'error')),
  msg text not null,
  data jsonb,
  error jsonb,
  stack text,
  platform text,
  app_version text
);

alter table public.error_logs enable row level security;

drop policy if exists "error_logs insert own" on public.error_logs;
create policy "error_logs insert own"
  on public.error_logs
  for insert to authenticated
  with check (user_id = auth.uid());

-- No SELECT/UPDATE/DELETE policies: deny-by-default for the client API.
-- Admin reads happen via the Dashboard SQL editor (service role bypasses RLS).

create index if not exists error_logs_created_at_idx
  on public.error_logs (created_at desc);

create index if not exists error_logs_user_id_created_at_idx
  on public.error_logs (user_id, created_at desc);

-- ── Server-side enforcement trigger ─────────────────────────────────────────
create or replace function public.limit_error_log_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recent bigint;
begin
  -- Force ownership server-side: ignore whatever the client sent.
  new.user_id := auth.uid();
  if new.user_id is null then
    raise exception 'not authenticated';
  end if;

  -- Per-user hourly cap (client batches + backs off; this is the backstop).
  select count(*) into v_recent
  from public.error_logs
  where user_id = new.user_id
    and created_at > now() - interval '1 hour';
  if v_recent >= 50 then
    raise exception 'error log rate limit exceeded';
  end if;

  -- Bound row size (client truncates too; belt-and-suspenders).
  new.msg := left(coalesce(new.msg, ''), 500);
  new.stack := left(coalesce(new.stack, ''), 4000);
  new.platform := left(coalesce(new.platform, ''), 20);
  new.app_version := left(coalesce(new.app_version, ''), 40);

  return new;
end;
$$;

drop trigger if exists error_logs_insert_guard on public.error_logs;
create trigger error_logs_insert_guard
  before insert on public.error_logs
  for each row execute function public.limit_error_log_insert();

revoke execute on function public.limit_error_log_insert() from public, anon;
