-- 0024_redeem_rate_limit_fix.sql
--
-- Restores brute-force protection on redeem_invite_code().
--
-- 0023 dropped the attempt ledger because a RAISE rolls back the whole
-- transaction, so a failure row could never persist. The fix is to stop raising
-- for failed attempts: invalid/expired redemptions are recorded and RETURNED as
-- a structured result, so the transaction commits. Hard lockout: after 5 failed
-- attempts in a rolling 15 minutes, the next call returns rate_limited.

-- 1. Attempt ledger. Server-side only: RLS on with no policies, and no client grants.
create table if not exists public.redeem_attempts (
  user_id      uuid        not null references auth.users (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists redeem_attempts_user_time_idx
  on public.redeem_attempts (user_id, attempted_at desc);

alter table public.redeem_attempts enable row level security;
revoke all on table public.redeem_attempts from public, anon, authenticated;

-- 2. redeem_invite_code(): return type changes (uuid -> jsonb), so drop first.
--    Success:  { "ok": true,  "couple_id": "<uuid>" }
--    Failure:  { "ok": false, "error": "invalid" | "expired" | "rate_limited" }
--    Other rejections (self_code, already_used, already_paired) still raise;
--    they are not counted as brute-force attempts.
drop function if exists public.redeem_invite_code(text);

create or replace function public.redeem_invite_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid      uuid := auth.uid();
  v_code     public.invite_codes;
  v_couple   public.couples;
  v_archived public.couples;
  v_now      timestamptz := now();
  v_recent   int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- Serialize this user's redemptions (advisory lock, not a profile row lock, so
  -- it cannot deadlock with the pair-wise profile lock taken further down).
  perform pg_advisory_xact_lock(hashtextextended('redeem_invite_code:' || v_uid::text, 0));

  -- Rolling window: forget attempts older than 15 minutes, then count the rest.
  delete from public.redeem_attempts
   where user_id = v_uid
     and attempted_at < v_now - interval '15 minutes';

  select count(*) into v_recent
    from public.redeem_attempts
   where user_id = v_uid;

  -- Locked out: do not record further attempts, so the window simply expires.
  if v_recent >= 5 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  if exists (select 1 from public.profiles where id = v_uid and couple_id is not null) then
    raise exception 'already_paired';
  end if;

  select * into v_code from public.invite_codes where code = upper(trim(p_code));
  if not found then
    insert into public.redeem_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if v_code.created_by = v_uid then
    raise exception 'self_code';
  end if;
  if v_code.used_at is not null then
    raise exception 'already_used';
  end if;
  if v_code.expires_at < v_now then
    insert into public.redeem_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  select * into v_couple from public.couples where id = v_code.couple_id;
  if not found then
    insert into public.redeem_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if v_couple.status <> 'pending' then
    raise exception 'already_paired';
  end if;
  if v_couple.user_a_id = v_uid then
    raise exception 'self_code';
  end if;

  -- Serialize concurrent pairings of the same two users (deterministic lock
  -- order => no deadlock), then re-check both profiles under the lock.
  perform 1
     from public.profiles p
    where p.id in (v_couple.user_a_id, v_uid)
    order by p.id
      for update;

  if exists (
    select 1 from public.profiles
     where id in (v_couple.user_a_id, v_uid)
       and couple_id is not null
  ) then
    raise exception 'already_paired';
  end if;

  update public.couples
     set user_b_id = v_uid, status = 'active', paired_at = v_now, updated_at = v_now
   where id = v_couple.id;

  -- Single use: the code is retired the moment it succeeds.
  update public.invite_codes set used_at = v_now where code = v_code.code;

  update public.profiles
     set couple_id = v_couple.id
   where id in (v_couple.user_a_id, v_uid);

  -- Re-pair inside the retention window: restore what the unpair soft-deleted,
  -- and stop the archive from being purged.
  select * into v_archived
    from public.couples c
   where c.status = 'unpaired'
     and c.purge_after is not null
     and c.purge_after > v_now
     and (
       (c.user_a_id = v_couple.user_a_id and c.user_b_id = v_uid)
       or (c.user_a_id = v_uid and c.user_b_id = v_couple.user_a_id)
     )
   order by c.unpaired_at desc nulls last
   limit 1;

  if found then
    update public.memories
       set deleted_at = null, couple_id = v_couple.id, updated_at = v_now
     where couple_id = v_archived.id
       and deleted_at = v_archived.unpaired_at;

    update public.calendar_items
       set deleted_at = null, couple_id = v_couple.id, updated_at = v_now
     where couple_id = v_archived.id
       and deleted_at = v_archived.unpaired_at;

    update public.couples set purge_after = null, updated_at = v_now where id = v_archived.id;
  end if;

  return jsonb_build_object('ok', true, 'couple_id', v_couple.id);
end $$;

revoke all on function public.redeem_invite_code(text) from public, anon;
grant execute on function public.redeem_invite_code(text) to authenticated;
