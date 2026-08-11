-- RelationshipOS — Migration 0020: Account lifecycle + realtime + cost hardening
-- Implements the approved audit follow-ups (2026-08-09):
--   1. unpair_me() RPC — the 0012 profiles with-check blocks direct couple_id=null
--      updates, so unpairing must go through a definer function.
--   2. delete_account() RPC — GDPR / App Store deletion; partner data preserved.
--   3. Realtime: publish profiles (id, couple_id only) so the live-unpair bounce
--      (app/_layout.tsx profile-unpair-watch) actually fires.
--   4. daily_snaps sender hardening + view_daily_snap RPC (no restore-deleted /
--      mutate-views abuse, no sender spoofing for streak inflation).
--   5. sign_media_urls RPC — one round trip instead of N signed-URL calls.
--   6. Missing hot-path indexes (wishlist expiry purge, partner reads, solo reads).

-- ── 1. unpair_me() ─────────────────────────────────────────────────────────
-- Sets the caller's couple_id to null (bypassing the 0012 with-check that exists
-- to stop couple_id mass-assignment). The 0011 on_profile_unpair trigger then
-- nullifies the partner's couple_id and resets the couple row. IDOR-guarded:
-- the update is scoped to the caller's own profile row only.
create or replace function public.unpair_me()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  update public.profiles
     set couple_id = null
   where id = v_uid
     and couple_id is not null;
end $$;

-- ── 2. delete_account() ────────────────────────────────────────────────────
-- Hard-deletes the caller's auth user (GDPR / App Store self-service deletion).
-- Cascade behavior made EXPLICIT:
--   • Paired: the partner's couple_id is nulled first (0011 resets the couple
--     row to pending), then the couple row is handed to the partner
--     (user_a_id -> partner) so the profile FK cascade does NOT delete it.
--     Rows authored by the partner (personal AND shared) survive and stay
--     visible. Rows authored by the departing user cascade-delete with their
--     profile (swipes, wishlist, calendar_items, memories + media rows,
--     invite_codes, own daily snaps) — hard delete, not anonymize.
--   • Storage files are NOT touched here: the client removes its own bucket
--     files best-effort BEFORE calling this (lib/auth.ts deleteAccount()),
--     because RLS storage deletes are impossible after the user is gone.
--   • created_by is NOT reassigned to the partner: the 0016 immutability
--     trigger coerces it back, and the FK cascade then removes the departing
--     user's authored rows — which is the documented behavior above.
create or replace function public.delete_account()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_couple  uuid;
  v_partner uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  select couple_id into v_couple from public.profiles where id = v_uid;

  if v_couple is not null then
    select case when c.user_a_id = v_uid then c.user_b_id else c.user_a_id end
      into v_partner
      from public.couples c
     where c.id = v_couple;

    if v_partner is not null then
      -- 1. Nullify the partner's link first — the 0011 trigger resets the couple
      --    row (user_b null, status pending, paired_at null).
      update public.profiles set couple_id = null where id = v_partner;
      -- 2. Hand the couple row to the partner so it survives the profile
      --    cascade (couples.user_a_id references profiles on delete cascade).
      update public.couples set user_a_id = v_partner where id = v_couple;
    end if;
  end if;

  -- Hard-delete the auth user; the profiles FK cascade removes the profile and
  -- every personal row owned by the user.
  delete from auth.users where id = v_uid;
end $$;

-- ── 3. Realtime: publish profiles (id, couple_id only) ─────────────────────
-- Column list (PG 15) restricts the broadcast to exactly what the client's
-- unpair-watch subscription needs — no PII beyond what's couple-visible anyway.
-- Guarded like 0003/0004 (idempotent re-runs).
do $$ begin
  alter publication supabase_realtime add table profiles (id, couple_id);
exception when others then null; end $$;

-- ── 4. daily_snaps sender hardening ────────────────────────────────────────
-- Replaces the single ALL policy with per-command policies:
--   INSERT must carry the caller's own sender_id (blocks streak spoofing).
--   UPDATE/DELETE only touch the caller's OWN snaps (blocks mutating the
--   partner's views_count/deleted_at/media_path). All view counting now flows
--   through the definer view_daily_snap() RPC below.
drop policy if exists "couple daily_snaps" on daily_snaps;

create policy "daily_snaps select own couple" on daily_snaps for select
  using (couple_id = current_couple_id());

create policy "daily_snaps insert own couple" on daily_snaps for insert
  with check (couple_id = current_couple_id() and sender_id = auth.uid());

create policy "daily_snaps update own rows" on daily_snaps for update
  using (sender_id = auth.uid())
  with check (sender_id = auth.uid() and couple_id = current_couple_id());

create policy "daily_snaps delete own rows" on daily_snaps for delete
  using (sender_id = auth.uid());

-- View counting as a definer RPC (RLS-free, couple-scoped, sender-aware).
-- Returns TRUE when the snap is now fully viewed (client then removes the
-- storage file — hard delete instead of soft-orphan accumulation).
create or replace function public.view_daily_snap(p_snap_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_row    daily_snaps;
  v_limit  int;
  v_deleted boolean := false;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  select * into v_row from public.daily_snaps where id = p_snap_id;
  if not found then raise exception 'not_found'; end if;
  if v_row.couple_id is distinct from public.current_couple_id() then
    raise exception 'not_authorized';
  end if;

  -- Viewing your own snap never consumes a view (sender history stays).
  if v_row.sender_id = v_uid then
    return false;
  end if;

  v_limit := case when v_row.view_mode = 'once' then 1 else 2 end;

  update public.daily_snaps
     set views_count = views_count + 1,
         deleted_at  = case when views_count + 1 >= v_limit then now() else deleted_at end
   where id = p_snap_id;

  v_deleted := (v_row.views_count + 1 >= v_limit);
  return v_deleted;
end $$;

-- ── 5. sign_media_urls() — batch signed URLs in ONE round trip ─────────────
-- Validates every path lives under the caller's user folder or couple folder
-- (defender against storage.create_signed_urls being RLS-blind), then signs.
-- Client falls back to per-path signing if this errors.
create or replace function public.sign_media_urls(p_paths text[])
returns table (path text, signed_url text)
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_couple text := public.current_couple_id()::text;
  v_owner  text;
  p        text;
  v_res    jsonb;
  v_item   jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_paths is null or array_length(p_paths, 1) = 0 then
    return;
  end if;

  foreach p in array p_paths loop
    v_owner := (storage.foldername(p))[1];
    if v_owner is distinct from v_couple and v_owner is distinct from v_uid::text then
      raise exception 'not_authorized';
    end if;
  end loop;

  v_res := storage.create_signed_urls('memory-media', p_paths, 3600);
  if v_res is null then raise exception 'sign_failed'; end if;

  for v_item in select * from jsonb_array_elements(v_res->'data') loop
    path := v_item->>'path';
    signed_url := v_item->>'signedUrl';
    return next;
  end loop;
end $$;

-- ── 6. Missing hot-path indexes ────────────────────────────────────────────
-- wishlist(both_liked_at): expire_old_wishlist() runs on EVERY wishlist read.
-- profiles(couple_id): partner-profile reads + 0011 unpair cleanup.
-- calendar_items/memories(created_by): solo-mode (created_by-scoped) reads.
create index if not exists wishlist_both_liked_at_idx on wishlist(both_liked_at);
create index if not exists profiles_couple_id_idx on profiles(couple_id);
create index if not exists calendar_items_created_by_idx on calendar_items(created_by);
create index if not exists memories_created_by_idx on memories(created_by);

-- ── 7. Grant lockdown (same pattern as 0019) ───────────────────────────────
revoke execute on function public.unpair_me() from public, anon;
revoke execute on function public.delete_account() from public, anon;
revoke execute on function public.view_daily_snap(uuid) from public, anon;
revoke execute on function public.sign_media_urls(text[]) from public, anon;

grant execute on function public.unpair_me() to authenticated, service_role;
grant execute on function public.delete_account() to authenticated, service_role;
grant execute on function public.view_daily_snap(uuid) to authenticated, service_role;
grant execute on function public.sign_media_urls(text[]) to authenticated, service_role;
