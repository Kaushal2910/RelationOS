-- RelationshipOS — Migration 0018: Wishlist 14-day shelf life
-- ---------------------------------------------------------------------------
-- Wishlist rows (personal likes + mutual matches) now expire after 14 days.
-- The feed RPC purges expired rows on every read (self-healing) and, when the
-- pg_cron extension is available, a nightly job sweeps them too. Clients are
-- expected to show a "kept for 14 days" note (see Wishlist screen).
-- ---------------------------------------------------------------------------

-- ── 1. Expiry helper ─────────────────────────────────────────────────────
-- Deletes every wishlist row whose like is older than 14 days. Runs as the
-- definer so it can sweep all users' rows regardless of the caller's RLS.
create or replace function public.expire_old_wishlist()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_deleted integer;
begin
  delete from wishlist
   where both_liked_at < now() - interval '14 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end $$;

grant execute on function public.expire_old_wishlist() to authenticated;

-- ── 2. Feed RPC: purge expired rows, then return the survivors ───────────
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

  -- Enforce the 14-day shelf life on read (self-healing cleanup).
  perform public.expire_old_wishlist();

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
        and w.both_liked_at >= now() - interval '14 days'
      union all
      -- My personal likes that aren't already a couple match
      select w.id, w.place_id, false, w.both_liked_at
      from wishlist w
      where w.created_by = p_user_id
        and w.couple_id is null
        and w.both_liked_at >= now() - interval '14 days'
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

-- ── 3. Nightly sweep (only when pg_cron is enabled) ──────────────────────
-- Supabase: toggle pg_cron in the dashboard database settings. Local CLI and
-- databases without the extension simply skip this job — the read-path purge
-- in step 2 still enforces the 14-day rule.
-- NOTE: the cron command uses a $job$ dollar-tag on purpose — a nested $$ would
-- terminate this do-block and the migration would fail to apply.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Idempotent: drop any previous job with the same name before scheduling.
    if exists (select 1 from cron.job where jobname = 'expire-wishlist-daily') then
      perform cron.unschedule('expire-wishlist-daily');
    end if;
    perform cron.schedule(
      'expire-wishlist-daily',
      '0 3 * * *',
      $job$select public.expire_old_wishlist()$job$
    );
  end if;
end $$;
