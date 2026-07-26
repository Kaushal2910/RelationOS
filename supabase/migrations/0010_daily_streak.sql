-- RelationshipOS — Daily Snap Streak Migration
-- Tracks a daily snap streak: increments ONLY when BOTH partners have sent a snap on the same day.

-- Add columns to couples table if they do not exist
alter table couples add column if not exists streak_count int not null default 0;
alter table couples add column if not exists last_streak_date date;

-- Trigger function to update couple streak on daily snap upload
create or replace function public.update_couple_streak()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_today date := current_date;
  v_yesterday date := current_date - 1;
  v_senders_count int;
  v_streak_count int;
  v_last_streak_date date;
begin
  -- Count how many distinct partners sent a snap today (including soft-deleted/viewed snaps)
  select count(distinct sender_id) into v_senders_count
    from daily_snaps
   where couple_id = new.couple_id
     and created_at::date = v_today;

  -- The streak only updates when BOTH partners have sent a snap today
  if v_senders_count >= 2 then
    select streak_count, last_streak_date
      into v_streak_count, v_last_streak_date
      from couples
     where id = new.couple_id;

    if v_last_streak_date is null then
      -- First time completing a daily streak
      update couples
         set streak_count = 1,
             last_streak_date = v_today
       where id = new.couple_id;
    elsif v_last_streak_date = v_yesterday then
      -- Consecutive day, increment
      update couples
         set streak_count = v_streak_count + 1,
             last_streak_date = v_today
       where id = new.couple_id;
    elsif v_last_streak_date < v_yesterday then
      -- Streak was broken (gap of more than 1 day), reset to 1
      update couples
         set streak_count = 1,
             last_streak_date = v_today
       where id = new.couple_id;
    end if;
    -- Note: If v_last_streak_date = v_today, it means both partners already sent snaps today
    -- and we already updated the streak, so we do nothing.
  end if;

  return new;
end;
$$;

-- Create the trigger
drop trigger if exists on_daily_snap_insert on daily_snaps;
create trigger on_daily_snap_insert
  after insert on daily_snaps
  for each row
  execute function public.update_couple_streak();
