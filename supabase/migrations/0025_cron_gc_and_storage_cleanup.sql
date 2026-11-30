-- RelationshipOS — Migration 0025: Server cleanup jobs (cron + GC RPCs)
-- ---------------------------------------------------------------------------
-- PR 1.1 finished the *database* half of retention: purge_expired_daily_snaps()
-- and purge_expired_unpaired_couples() (0023) delete rows and hand back the
-- Storage objects a job must remove. Nothing called them yet. This migration
-- adds the server-side plumbing:
--
--   A. get_user_storage_paths(p_user_id)      — every Storage object a user
--      owns across avatars / memory-media / daily-snaps. Used by the
--      delete-account Edge Function (RLS storage deletes are impossible once
--      the auth user is gone).
--   B. prepare_user_for_deletion(p_user_id)   — atomically dismantles the
--      account so auth.admin.deleteUser() succeeds with ZERO FK errors and the
--      surviving partner keeps every row they authored.
--   C. Scheduling                             — daily wishlist sweep +
--      hourly `storage-gc` Edge Function call, both guarded so a bare local
--      stack (no pg_cron / pg_net / Vault secrets) still resets cleanly.
--
-- Grants: the two new RPCs rewrite other users' data, so they are service-role
-- only (revoked from public/anon/authenticated), matching 0023's purge RPCs.
--
-- IDEMPOTENT: every object is `create or replace` / guarded, and every cron job
-- is unscheduled before it is (re)scheduled. Re-applying this file after
-- enabling pg_cron + pg_net and seeding the Vault secrets creates the jobs.
--
-- Depends on: 0011/0023 (unpair triggers), 0015/0016 (owner-folder storage
-- layout), 0020 (delete_account semantics), 0023 (purge RPCs, retention).
-- ---------------------------------------------------------------------------

-- ═══════════════════════════════════════════════════════════════════════════
-- A. OWNED STORAGE PATHS
-- ═══════════════════════════════════════════════════════════════════════════
-- Two sources are needed to be exhaustive:
--   • storage.objects rows under the user's own folder (`<uid>/…`). 0015/0016
--     put avatars, solo memory media and solo snaps there.
--   • table rows that reference a path: memory_media.url for memories the user
--     authored (their file may live in the *couple* folder) and
--     daily_snaps.media_path for snaps the user sent.
-- Rows are de-duplicated and blank paths dropped, so the caller can group by
-- bucket and call storage.remove() directly.
create or replace function public.get_user_storage_paths(p_user_id uuid)
returns table (bucket text, media_path text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user_id is null then
    raise exception 'invalid_user_id';
  end if;

  return query
  with owned as (
    -- Avatars uploaded under the user's own folder (0016 policy).
    select 'avatars'::text as bucket, o.name as media_path
      from storage.objects o
     where o.bucket_id = 'avatars'
       and (storage.foldername(o.name))[1] = p_user_id::text

    union

    -- Solo memory media uploaded under the user's own folder (0015 policy).
    select 'memory-media'::text, o.name
      from storage.objects o
     where o.bucket_id = 'memory-media'
       and (storage.foldername(o.name))[1] = p_user_id::text

    union

    -- Solo snaps uploaded under the user's own folder (0015 policy).
    select 'daily-snaps'::text, o.name
      from storage.objects o
     where o.bucket_id = 'daily-snaps'
       and (storage.foldername(o.name))[1] = p_user_id::text

    union

    -- Media of the memories the user authored (personal or shared — the path
    -- itself may sit in a couple folder, which is fine: the memory row is
    -- deleted with the user, so its files are orphaned without this).
    select 'memory-media'::text, mm.url
      from public.memory_media mm
      join public.memories m on m.id = mm.memory_id
     where m.created_by = p_user_id

    union

    -- Snaps the user sent (couple-scoped rows cascade with sender_id).
    select 'daily-snaps'::text, ds.media_path
      from public.daily_snaps ds
     where ds.sender_id = p_user_id
  )
  select o.bucket, o.media_path
    from owned o
   where o.media_path is not null
     and btrim(o.media_path) <> ''
   order by o.bucket, o.media_path;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- B. ACCOUNT DELETION PREPARATION
-- ═══════════════════════════════════════════════════════════════════════════
-- auth.admin.deleteUser() only fails on a REFERENCES that is NOT cascade/set
-- null; every FK here already is one (verified across 0002–0024):
--   profiles.id -> auth.users(id)            CASCADE
--   couples.user_a_id -> profiles(id)        CASCADE   <- the dangerous one
--   couples.user_b_id -> profiles(id)        SET NULL
--   invite_codes.created_by -> profiles(id)  CASCADE
--   swipes.user_id -> profiles(id)           CASCADE
--   wishlist.created_by -> profiles(id)      CASCADE
--   calendar_items.created_by -> profiles(id) CASCADE
--   memories.created_by -> profiles(id)      CASCADE
--   memory_media.memory_id -> memories(id)   CASCADE
--   daily_snaps.sender_id -> profiles(id)    CASCADE
--   error_logs.user_id -> auth.users(id)     CASCADE  (0021)
--   redeem_attempts.user_id -> auth.users(id) CASCADE (0024)
--
-- "No FK error" is therefore not enough: couples.user_a_id CASCADE means simply
-- deleting the profile would take the whole couple row — and with it every
-- shared memory, calendar item, wishlist match and snap BELONGING TO THE
-- PARTNER. The function below dismantles the pair first, so the surviving
-- partner keeps:
--   • their profile and every personal row (couple_id IS NULL),
--   • every row THEY authored in the couple — re-scoped to personal
--     (couple_id := NULL) so RLS's `created_by = auth.uid()` branch keeps
--     serving it once the pair is gone and they are solo again.
-- Only the departing user's own rows are deleted.
--
-- Deliberately left couple-scoped (the couple row survives, so nothing is
-- destroyed by the deletion — they are merely invisible to the now-solo partner
-- and are swept by the normal retention passes):
--   • mutual-match wishlist rows (created_by IS NULL) — each partner already
--     has an equivalent personal like row (0015 writes one per like), so no
--     information is lost;
--   • daily snaps the partner sent — 24h-ephemeral by design (0023 A1) and
--     couple-scoped by RLS (0020), so a solo user could not open them anyway.
create or replace function public.prepare_user_for_deletion(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_couple   uuid;
  v_partner  uuid;
  v_survivor uuid;
  v_row      record;
begin
  if p_user_id is null then
    raise exception 'invalid_user_id';
  end if;

  -- Lock the profile row: concurrent deletes / unpairs serialize here. A
  -- missing profile means the work is already done (idempotent).
  select p.couple_id into v_couple
    from public.profiles p
   where p.id = p_user_id
     for update;
  if not found then
    return;
  end if;

  -- ── 1. Live couple: hand the partner back their own rows ────────────────
  if v_couple is not null then
    select case when c.user_a_id = p_user_id then c.user_b_id else c.user_a_id end
      into v_partner
      from public.couples c
     where c.id = v_couple;

    if v_partner is not null
       and v_partner <> p_user_id
       and exists (select 1 from public.profiles p2 where p2.id = v_partner) then
      -- The partner keeps everything they authored; the departing user's rows
      -- are removed in step 3. The 0016 immutability trigger only coerces
      -- created_by, so re-scoping couple_id is safe here.
      update public.memories
         set couple_id = null
       where couple_id = v_couple
         and created_by = v_partner;

      update public.calendar_items
         set couple_id = null
       where couple_id = v_couple
         and created_by = v_partner;

      -- Hand the couple row to the partner BEFORE detaching them: user_a_id
      -- CASCADEs from profiles, so without this the row (and its snaps, wishlist
      -- matches and any row not authored by the partner) would be deleted with
      -- the departing profile.
      update public.couples
         set user_a_id = v_partner,
             user_b_id = null,
             status    = case
                           when status = 'active'
                             then 'pending'::public.couple_status
                           else status
                         end,
             paired_at = null,
             updated_at = now()
       where id = v_couple;

      -- Detach the partner; the 0011/0023 unpair trigger nullifies the
      -- departing user's couple_id as well, leaving both profiles solo.
      update public.profiles
         set couple_id = null
       where id = v_partner;
    end if;
  end if;

  -- ── 2. Detach the departing user from every remaining couple row ─────────
  -- The live couple was handed over above. Anything left is a previous
  -- (archived) couple, a pending invite nobody joined, or a stale row — all of
  -- which are either handed to their surviving member or dropped when empty.
  for v_row in
    select c.id, c.user_a_id, c.user_b_id, c.status
      from public.couples c
     where c.user_a_id = p_user_id
        or c.user_b_id = p_user_id
     order by c.id
       for update
  loop
    v_survivor := case
                    when v_row.user_a_id = p_user_id then v_row.user_b_id
                    else v_row.user_a_id
                  end;

    if v_survivor is null or v_survivor = p_user_id then
      -- No surviving member: an empty shell (a pending invite nobody joined).
      delete from public.couples where id = v_row.id;
    else
      -- Hand the row to the surviving member so its shared rows are not
      -- cascaded away with us. user_a_id CASCADEs from profiles, so the
      -- survivor must occupy that column; a pair that lost a member can no
      -- longer be 'active', so it drops back to 'pending' (ready to be paired
      -- again, exactly like a freshly minted invite).
      update public.couples
         set user_a_id  = v_survivor,
             user_b_id  = null,
             status     = case
                            when v_row.status = 'active'
                              then 'pending'::public.couple_status
                            else v_row.status
                          end,
             paired_at  = case
                            when v_row.status = 'active' then null
                            else paired_at
                          end,
             updated_at = now()
       where id = v_row.id;
    end if;
  end loop;

  -- ── 3. Delete only the departing user's own rows ─────────────────────────
  -- Ordered children-first; each FK cascade would do this anyway, but doing it
  -- explicitly keeps the behaviour readable and independent of cascade changes.
  delete from public.daily_snaps     where sender_id  = p_user_id;
  delete from public.memories        where created_by = p_user_id; -- -> memory_media
  delete from public.calendar_items  where created_by = p_user_id;
  delete from public.wishlist        where created_by = p_user_id;
  delete from public.swipes          where user_id    = p_user_id;
  delete from public.invite_codes    where created_by = p_user_id;
  delete from public.redeem_attempts where user_id    = p_user_id;
  delete from public.error_logs      where user_id    = p_user_id;
  delete from public.profiles        where id         = p_user_id;
end $$;

-- ── Grants: service role only (same posture as 0023's purge RPCs) ──────────
revoke execute on function public.get_user_storage_paths(uuid) from public, anon, authenticated;
revoke execute on function public.prepare_user_for_deletion(uuid) from public, anon, authenticated;

grant execute on function public.get_user_storage_paths(uuid) to service_role;
grant execute on function public.prepare_user_for_deletion(uuid) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- C. SCHEDULING (pg_cron + pg_net)
-- ═══════════════════════════════════════════════════════════════════════════
-- Every dependency is optional:
--   • pg_cron      — job runner. Absent → no jobs, no error.
--   • pg_net       — async HTTP for the storage-gc call. Absent → no GC job.
--   • supabase_vault — the Edge Function URL + shared secret live here, never
--                    in cron.job and never in this file. Not seeded → no GC
--                    job (the RPCs stay callable by hand / by CI).
-- `supabase db reset` on a bare local stack therefore succeeds untouched.
--
-- NOTE: the job commands use a $job$ dollar-tag on purpose — a nested $$ would
-- terminate this do-block (the 0018 lesson recorded in STATUS.md).
do $$
declare
  v_url    text;
  v_secret text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice '0025: pg_cron absent — job scheduling skipped';
    return;
  end if;

  -- Daily wishlist sweep. 0018 already scheduled this job when pg_cron was
  -- present; re-declaring it here keeps a database that never had it in sync.
  if exists (select 1 from cron.job where jobname = 'expire-wishlist-daily') then
    perform cron.unschedule('expire-wishlist-daily');
  end if;
  perform cron.schedule(
    'expire-wishlist-daily',
    '0 3 * * *',
    $job$select public.expire_old_wishlist()$job$
  );

  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice '0025: pg_net absent — storage-gc schedule skipped';
    return;
  end if;

  if to_regclass('vault.decrypted_secrets') is null then
    raise notice '0025: supabase_vault absent — storage-gc schedule skipped';
    return;
  end if;

  select ds.decrypted_secret into v_url
    from vault.decrypted_secrets ds
   where ds.name = 'EDGE_FUNCTIONS_BASE_URL';

  select ds.decrypted_secret into v_secret
    from vault.decrypted_secrets ds
   where ds.name = 'GC_WEBHOOK_SECRET';

  if coalesce(btrim(v_url), '') = '' or coalesce(btrim(v_secret), '') = '' then
    raise notice '0025: EDGE_FUNCTIONS_BASE_URL / GC_WEBHOOK_SECRET not in Vault — storage-gc schedule skipped';
    return;
  end if;

  -- Hourly storage GC. The secrets are re-read from Vault on every run so
  -- rotation needs no migration (see docs/r2-storage-setup.md).
  if exists (select 1 from cron.job where jobname = 'storage-gc-hourly') then
    perform cron.unschedule('storage-gc-hourly');
  end if;
  perform cron.schedule(
    'storage-gc-hourly',
    '7 * * * *',
    $job$
      select net.http_post(
        url := (
          select ds.decrypted_secret
            from vault.decrypted_secrets ds
           where ds.name = 'EDGE_FUNCTIONS_BASE_URL'
        ) || '/storage-gc',
        body := '{}'::jsonb,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'X-Internal-Secret', (
            select ds.decrypted_secret
              from vault.decrypted_secrets ds
             where ds.name = 'GC_WEBHOOK_SECRET'
          )
        ),
        timeout_milliseconds := 30000
      );
    $job$
  );

  raise notice '0025: scheduled expire-wishlist-daily (03:00) and storage-gc-hourly';
end $$;
