-- 0013_streak_fixes.sql
-- Fixes: serializable isolation for concurrent snap race + IST timezone alignment
-- + exclude soft-deleted snaps from sender count

create or replace function public.update_couple_streak()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_today date := (current_timestamp at time zone 'Asia/Kolkata')::date;
  v_yesterday date := (current_timestamp at time zone 'Asia/Kolkata')::date - 1;
  v_senders_count int;
  v_streak_count int;
  v_last_streak_date date;
begin
  -- SERIALIZABLE prevents race when both partners upload simultaneously
  set transaction isolation level serializable;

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