-- Migration 0014: Replace client-side JS filtering with a single RPC seek.
-- fetchUnloggedPastCalendarItem was fetching ALL past calendar items + ALL memories
-- and doing O(n*m) set intersection on the client. This RPC does it server-side in O(1).

create or replace function get_unlogged_past_calendar_item(p_couple_id uuid)
returns setof calendar_items
language plpgsql security definer as $$
begin
  return query
    select ci.*
    from calendar_items ci
    where ci.couple_id = p_couple_id
      and ci.starts_at < now()
      and ci.deleted_at is null
      and ci.status = 'planned'
      and not exists (
        select 1 from memories m
        where m.couple_id = p_couple_id
          and m.deleted_at is null
          and (
            m.calendar_item_id = ci.id
            or (m.place_id = ci.place_id and m.memory_date = ci.starts_at::date)
          )
      )
    order by ci.starts_at desc
    limit 1;
end $$;