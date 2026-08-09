-- RelationshipOS — Migration 0015: Solo Mode
-- Unblocks Wishlist / Calendar / Memories for solo (unpaired) users and adds
-- the "both liked" union semantics for paired users.
--
-- Design: couple_id becomes nullable; ownership is scoped through the existing
-- created_by column. A row is visible to its creator always, and to both
-- partners when it carries a couple_id. No fake "solo couple" rows, no data
-- migration for storage.
--
-- Run after 0012/0013/0014.

-- ── 1. Nullable couple_id ────────────────────────────────────────────────
alter table wishlist      alter column couple_id drop not null;
alter table calendar_items alter column couple_id drop not null;
alter table memories       alter column couple_id drop not null;

-- ── 2. Personal wishlist ownership ───────────────────────────────────────
-- Every like now produces a personal wishlist row (created_by = swiper,
-- couple_id = null). Legacy couple-match rows keep created_by = null.
alter table wishlist add column if not exists created_by uuid references profiles(id) on delete cascade;
create index if not exists wishlist_created_by_idx on wishlist(created_by);

-- Idempotency target for personal-row inserts (also used by ON CONFLICT inference).
create unique index if not exists wishlist_personal_unique_idx
  on wishlist (created_by, place_id) where couple_id is null;

-- Backfill personal rows from existing likes so pre-migration likes surface
-- in the wishlist too. Idempotent via the partial unique index.
insert into wishlist (created_by, couple_id, place_id, both_liked_at)
select s.user_id, null, s.place_id, s.created_at
from swipes s
where s.decision = 'like'
on conflict (created_by, place_id) where couple_id is null do nothing;

-- ── 3. RLS: owner-or-couple scoping ──────────────────────────────────────
-- current_couple_id() is NULL for solo users, so `couple_id = current_couple_id()`
-- never matches solo — solo access flows entirely through created_by.

drop policy if exists "couple calendar_items" on calendar_items;
create policy "own or couple calendar_items" on calendar_items for all
  using (created_by = auth.uid() or couple_id = current_couple_id())
  with check (created_by = auth.uid() or couple_id = current_couple_id());

drop policy if exists "couple memories" on memories;
create policy "own or couple memories" on memories for all
  using (created_by = auth.uid() or couple_id = current_couple_id())
  with check (created_by = auth.uid() or couple_id = current_couple_id());

drop policy if exists "couple memory_media" on memory_media;
create policy "own or couple memory_media" on memory_media for all
  using (exists (
    select 1 from memories m
    where m.id = memory_media.memory_id
      and (m.created_by = auth.uid() or m.couple_id = current_couple_id())
  ))
  with check (exists (
    select 1 from memories m
    where m.id = memory_media.memory_id
      and (m.created_by = auth.uid() or m.couple_id = current_couple_id())
  ));

-- Wishlist: still no INSERT policy — rows are only written by the definer
-- trigger/RPCs below (keeps the 0012 write-bypass hardening intact).
drop policy if exists "wishlist select own couple" on wishlist;
drop policy if exists "wishlist update own couple" on wishlist;
drop policy if exists "wishlist delete own couple" on wishlist;

create policy "wishlist select own or couple" on wishlist for select
  using (created_by = auth.uid() or couple_id = current_couple_id());

create policy "wishlist update own or couple" on wishlist for update
  using (created_by = auth.uid() or couple_id = current_couple_id())
  with check (created_by = auth.uid() or couple_id = current_couple_id());

create policy "wishlist delete own or couple" on wishlist for delete
  using (created_by = auth.uid() or couple_id = current_couple_id());

-- ── 4. Swipe trigger: personal row + couple match ────────────────────────
-- Every 'like' now writes a personal wishlist row (visible to the swiper
-- solo or paired). The mutual-match insert for active couples is unchanged.
create or replace function handle_swipe_match()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_couple couples%rowtype;
  v_partner uuid;
begin
  if new.decision <> 'like' then return new; end if;

  -- Personal row — idempotent via wishlist_personal_unique_idx.
  insert into wishlist (created_by, couple_id, place_id, both_liked_at)
  values (new.user_id, null, new.place_id, now())
  on conflict (created_by, place_id) where couple_id is null do nothing;

  -- Couple match: paired + partner already liked the same place → shared row.
  select c.* into v_couple from couples c
    join profiles p on p.couple_id = c.id
    where p.id = new.user_id and c.status = 'active';
  if not found then return new; end if;

  v_partner := case when v_couple.user_a_id = new.user_id
                    then v_couple.user_b_id else v_couple.user_a_id end;
  if v_partner is null then return new; end if;

  if exists (select 1 from swipes s
             where s.user_id = v_partner
               and s.place_id = new.place_id
               and s.decision = 'like') then
    insert into wishlist (couple_id, place_id)
    values (v_couple.id, new.place_id)
    on conflict (couple_id, place_id) do nothing;
  end if;
  return new;
end $$;

-- ── 5. Wishlist feed RPC ─────────────────────────────────────────────────
-- Union of MY personal likes + mutual couple matches (partner-only likes are
-- deliberately invisible — privacy decision, see STATUS.md). Couple rows win
-- dedup and get both_liked = true (drives the UI glow).
create or replace function get_wishlist_for_user(p_user_id uuid)
returns table (
  id         uuid,
  place_id   uuid,
  both_liked boolean,
  liked_at   timestamptz,
  place      jsonb
)
language plpgsql security definer set search_path = public as $$
declare
  v_couple uuid;
begin
  if p_user_id is distinct from auth.uid() then
    raise exception 'not_authorized';
  end if;

  select p.couple_id into v_couple from profiles p where p.id = p_user_id;

  return query
  select y.id, y.place_id, y.both_liked, y.liked_at, to_jsonb(pl.*) as place
  from (
    select distinct on (x.place_id) x.id, x.place_id, x.both_liked, x.liked_at
    from (
      -- Mutual matches (couple rows)
      select w.id, w.place_id, true as both_liked, w.both_liked_at as liked_at
      from wishlist w
      where v_couple is not null and w.couple_id = v_couple
      union all
      -- My personal likes that aren't already a couple match
      select w.id, w.place_id, false, w.both_liked_at
      from wishlist w
      where w.created_by = p_user_id
        and w.couple_id is null
        and not (v_couple is not null and exists (
          select 1 from wishlist c2
          where c2.couple_id = v_couple and c2.place_id = w.place_id
        ))
    ) x
    order by x.place_id, x.both_liked desc
  ) y
  join places pl on pl.id = y.place_id
  order by y.both_liked desc, y.liked_at desc;
end $$;

grant execute on function get_wishlist_for_user(uuid) to authenticated;

-- ── 6. Storage: owner-folder access ──────────────────────────────────────
-- Replaces the couple-folder-only policy (0012). Solo users upload under
-- their own user-id folder; couples keep the couple-id folder. Text compare
-- (no ::uuid cast) keeps the 0012 cast-safety hardening.
-- Also unbreaks memory uploads: clients now prefix paths with the owner id
-- (previously `${memoryId}/…` violated the couple-folder policy).
drop policy if exists "couple_bucket_access" on storage.objects;
create policy "owner_bucket_access" on storage.objects for all
  using (
    bucket_id in ('daily-snaps', 'memory-media')
    and (storage.foldername(name))[1] in (current_couple_id()::text, auth.uid()::text)
  )
  with check (
    bucket_id in ('daily-snaps', 'memory-media')
    and (storage.foldername(name))[1] in (current_couple_id()::text, auth.uid()::text)
  );

-- ── 7. Pairing merge RPC ─────────────────────────────────────────────────
-- Called by EACH user right after pairing (safe: everything is scoped to
-- created_by = caller). Adopts future solo plans into the couple, auto-matches
-- common likes, and deliberately leaves memories private (shared only via an
-- explicit per-memory share from the client). Returns the number of new
-- common matches so the client can show ONE summary popup.
create or replace function merge_solo_data_on_pair()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_couple  uuid;
  v_partner uuid;
  v_matches integer := 0;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  select p.couple_id into v_couple from profiles p where p.id = v_uid;
  if v_couple is null then raise exception 'not_paired'; end if;

  select case when c.user_a_id = v_uid then c.user_b_id else c.user_a_id end
    into v_partner
    from couples c
   where c.id = v_couple and c.status = 'active';
  if v_partner is null then raise exception 'not_paired'; end if;

  -- 1. Adopt my future solo plans into the couple. Past plans stay private
  --    (still visible to me via the created_by RLS branch).
  update calendar_items
     set couple_id = v_couple, updated_at = now()
   where created_by = v_uid
     and couple_id is null
     and deleted_at is null
     and starts_at >= now();

  -- 2. My personal likes that the partner also liked → shared couple rows.
  --    Idempotent; if both devices race, one side inserts and the other no-ops.
  with common_likes as (
    select w.place_id
    from wishlist w
    where w.created_by = v_uid
      and w.couple_id is null
      and exists (
        select 1 from swipes s
        where s.user_id = v_partner
          and s.place_id = w.place_id
          and s.decision = 'like'
      )
  )
  insert into wishlist (couple_id, place_id, both_liked_at)
  select v_couple, cl.place_id, now() from common_likes cl
  on conflict (couple_id, place_id) do nothing;

  get diagnostics v_matches = row_count;

  -- Memories intentionally untouched: private until explicitly shared.
  return v_matches;
end $$;

grant execute on function merge_solo_data_on_pair() to authenticated;
