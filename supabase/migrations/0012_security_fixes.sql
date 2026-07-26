-- RelationshipOS — Migration 0012: Security patches and access control hardening
-- Resolves profile hijacking, wishlist write bypasses, active couple concurrency,
-- invite code lifecycle window, and storage bucket path traversal.

-- 1. Hardening Profile Updates (Profiles Hijacking prevention)
drop policy if exists "profiles update own" on profiles;
create policy "profiles update own" on profiles
  for update
  using (auth.uid() = id)
  with check (
    auth.uid() = id
    -- Prevent client-side updates from altering couple_id directly
    and (couple_id is not distinct from current_couple_id())
  );

-- 2. Restricting Wishlist Write Access (Select/Update/Delete only, no direct insert)
drop policy if exists "couple wishlist" on wishlist;

create policy "wishlist select own couple" on wishlist for select
  using (couple_id = current_couple_id());

create policy "wishlist update own couple" on wishlist for update
  using (couple_id = current_couple_id())
  with check (couple_id = current_couple_id());

create policy "wishlist delete own couple" on wishlist for delete
  using (couple_id = current_couple_id());

-- 3. Active Couples Concurrency Enforcement
create unique index if not exists couples_user_a_active_idx on couples(user_a_id) where (status = 'active');
create unique index if not exists couples_user_b_active_idx on couples(user_b_id) where (status = 'active');

-- 4. Hardening Invite Code Lifecycle
alter table invite_codes alter column expires_at set default (now() + interval '15 minutes');

-- 5. Hardening Storage Bucket Path Isolation (avoid UUID cast errors & bypasses)
drop policy if exists "couple_bucket_access" on storage.objects;

create policy "couple_bucket_access" on storage.objects for all
  using (
    bucket_id in ('daily-snaps', 'memory-media')
    and (storage.foldername(name))[1] = current_couple_id()::text
  )
  with check (
    bucket_id in ('daily-snaps', 'memory-media')
    and (storage.foldername(name))[1] = current_couple_id()::text
  );
