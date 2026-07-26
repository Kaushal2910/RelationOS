-- RelationshipOS — Unpair Safeguard Trigger
-- Automatically nullifies couple references when one partner unpairs.

create or replace function public.handle_unpair_cleanup()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old_couple_id uuid;
begin
  if old.couple_id is not null and new.couple_id is null then
    v_old_couple_id := old.couple_id;

    -- Nullify the other partner's profile
    update public.profiles
       set couple_id = null
     where couple_id = v_old_couple_id
       and id <> old.id;

    -- Reset the couple status or remove user_b
    update public.couples
       set user_b_id = null,
           status = 'pending',
           paired_at = null,
           updated_at = now()
     where id = v_old_couple_id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_profile_unpair on public.profiles;
create trigger on_profile_unpair
  after update of couple_id on public.profiles
  for each row
  when (old.couple_id is not null and new.couple_id is null)
  execute function public.handle_unpair_cleanup();
