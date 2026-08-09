-- RelationshipOS — Migration 0016: Security hardening (post-0015 RLS audit)
-- Findings closed:
--   1. avatar storage writes unscoped → any auth user could overwrite/delete
--      another user's avatar (medium, pre-existing from 0007)
--   2. created_by spoofable on insert/update → cross-scope row injection (low)
--   3. wishlist update could move personal rows into another couple (low)
--   4. redundant daily-snaps policies superseded by 0015's owner_bucket_access

-- ── 1. Avatar storage: scope writes to the caller's own user folder ──────
-- uploadAvatar already writes `${userId}/…`; this makes the policy match.
-- Public read (avatars_public_read) is intentional and stays.
drop policy if exists "avatars_auth_insert" on storage.objects;
drop policy if exists "avatars_auth_update" on storage.objects;
drop policy if exists "avatars_auth_delete" on storage.objects;

create policy "avatars_auth_insert" on storage.objects for insert
  with check (
    bucket_id = 'avatars'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "avatars_auth_update" on storage.objects for update
  using (
    bucket_id = 'avatars'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "avatars_auth_delete" on storage.objects for delete
  using (
    bucket_id = 'avatars'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ── 2. created_by immutability ───────────────────────────────────────────
-- UPDATE policies cannot reference OLD, so a trigger enforces that
-- created_by never changes (blocks attribution spoofing → cross-scope
-- injection). Coerces rather than raises so definer flows (e.g. 0015's
-- merge RPC, which updates couple_id but not created_by) never break.
create or replace function enforce_created_by_immutable()
returns trigger language plpgsql as $$
begin
  if new.created_by is distinct from old.created_by then
    new.created_by := old.created_by;
  end if;
  return new;
end $$;

drop trigger if exists trg_calendar_items_created_by_immutable on calendar_items;
create trigger trg_calendar_items_created_by_immutable
  before update on calendar_items
  for each row execute function enforce_created_by_immutable();

drop trigger if exists trg_memories_created_by_immutable on memories;
create trigger trg_memories_created_by_immutable
  before update on memories
  for each row execute function enforce_created_by_immutable();

drop trigger if exists trg_wishlist_created_by_immutable on wishlist;
create trigger trg_wishlist_created_by_immutable
  before update on wishlist
  for each row execute function enforce_created_by_immutable();

-- ── 3. calendar_items / memories: split ALL → per-command policies ───────
-- INSERT must carry the caller's own created_by (definer RPCs bypass RLS,
-- so the trigger/RPC write paths are unaffected).
-- UPDATE may touch own private rows or any row in the caller's couple, but
-- cannot move a row between scopes: private rows stay own-created, couple
-- rows stay within the caller's couple (so a partner can't unshare someone
-- else's memory either).
drop policy if exists "own or couple calendar_items" on calendar_items;

create policy "calendar_items select own or couple" on calendar_items for select
  using (created_by = auth.uid() or couple_id = current_couple_id());

create policy "calendar_items insert own" on calendar_items for insert
  with check (
    created_by = auth.uid()
    and (couple_id is null or couple_id = current_couple_id())
  );

create policy "calendar_items update own or couple" on calendar_items for update
  using (created_by = auth.uid() or couple_id = current_couple_id())
  with check (
    (couple_id is null and created_by = auth.uid())
    or (couple_id is not null and couple_id = current_couple_id())
  );

create policy "calendar_items delete own or couple" on calendar_items for delete
  using (created_by = auth.uid() or couple_id = current_couple_id());

drop policy if exists "own or couple memories" on memories;

create policy "memories select own or couple" on memories for select
  using (created_by = auth.uid() or couple_id = current_couple_id());

create policy "memories insert own" on memories for insert
  with check (
    created_by = auth.uid()
    and (couple_id is null or couple_id = current_couple_id())
  );

create policy "memories update own or couple" on memories for update
  using (created_by = auth.uid() or couple_id = current_couple_id())
  with check (
    (couple_id is null and created_by = auth.uid())
    or (couple_id is not null and couple_id = current_couple_id())
  );

create policy "memories delete own or couple" on memories for delete
  using (created_by = auth.uid() or couple_id = current_couple_id());

-- ── 4. wishlist: updates cannot move rows between scopes ─────────────────
drop policy if exists "wishlist update own or couple" on wishlist;
create policy "wishlist update own or couple" on wishlist for update
  using (created_by = auth.uid() or couple_id = current_couple_id())
  with check (
    (couple_id is null and created_by = auth.uid())
    or (couple_id is not null and couple_id = current_couple_id())
  );

-- ── 5. Drop redundant daily-snaps policies ───────────────────────────────
-- Fully superseded by owner_bucket_access (0015): same bucket, and their
-- folder check (couple only) is a subset of {couple, user}. Permissive
-- policies OR together, so removing these changes no behavior.
drop policy if exists "couple_daily_snaps_upload" on storage.objects;
drop policy if exists "couple_daily_snaps_read" on storage.objects;
drop policy if exists "couple_daily_snaps_delete" on storage.objects;
