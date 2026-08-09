-- RelationshipOS — Migration 0017: Streak trigger lock fix
-- ---------------------------------------------------------------------------
-- BUG: 0013's `set transaction isolation level serializable;` was placed
-- INSIDE the update_couple_streak() trigger. Under Supabase/PostgREST every
-- request is already wrapped in an open transaction, so changing the
-- isolation level mid-transaction aborts the statement:
--
--   ERROR: SET TRANSACTION ISOLATION LEVEL must be called before any query
--
-- which surfaces to the app as the mangled "SET TRANSACTION ISOLATION LEVEL
-- Environment variable TRANSACTION ISOLATION LEVEL not defined" and makes
-- EVERY daily snap insert fail with "Failed to send snap".
--
-- FIX: serialize the "both partners snapped today" race with a
-- transaction-scoped advisory lock keyed per couple. Same guarantee 0013
-- wanted from SERIALIZABLE, without needing to touch the isolation level.
-- ---------------------------------------------------------------------------

create or replace function public.update_couple_streak()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_today date := (current_timestamp at time zone 'Asia/Kolkata')::date;
  v_yesterday date := (current_timestamp at time zone 'Asia/Kolkata')::date - 1;
  v_senders_count int;
  v_streak_count int;
  v_last_streak_date date;
begin
  -- Serialize concurrent inserts per couple: the second concurrent insert
  -- blocks until the first commits, then re-counts with both senders visible.
  perform pg_advisory_xact_lock(hashtext('update_couple_streak:' || new.couple_id::text));

  -- Count distinct senders today, excluding soft-deleted (fully-viewed) snaps
  select count(distinct sender_id) into v_senders_count
    from daily_snaps
   where couple_id = new.couple_id
     and (created_at at time zone 'Asia/Kolkata')::date = v_today
     and deleted_at is null;

  if v_senders_count >= 2 then
    select streak_count, last_streak_date
      into v_streak_count, v_last_streak_date
      from couples
     where id = new.couple_id;

    if v_last_streak_date is null then
      update couples
         set streak_count = 1,
             last_streak_date = v_today
       where id = new.couple_id;
    elsif v_last_streak_date = v_yesterday then
      update couples
         set streak_count = v_streak_count + 1,
             last_streak_date = v_today
       where id = new.couple_id;
    elsif v_last_streak_date < v_yesterday then
      update couples
         set streak_count = 1,
             last_streak_date = v_today
       where id = new.couple_id;
    end if;
  end if;

  return new;
end;
$$;
