-- 0008_daily_snaps.sql
-- Database schema for Daily Snaps (View Once/Twice)

create table daily_snaps (
  id           uuid primary key default gen_random_uuid(),
  couple_id    uuid not null references couples(id) on delete cascade,
  sender_id    uuid not null references profiles(id) on delete cascade,
  media_path   text not null,
  caption      text,
  view_mode    text not null default 'once', -- 'once' or 'twice'
  views_count  int not null default 0,
  created_at   timestamptz default now(),
  deleted_at   timestamptz
);

create index on daily_snaps(couple_id, created_at);

-- Enable RLS
alter table daily_snaps enable row level security;

-- RLS Policies
create policy "couple daily_snaps" on daily_snaps for all
  using (couple_id = current_couple_id())
  with check (couple_id = current_couple_id());

-- Storage Bucket configuration helper (reusing the mechanism from profile avatars)
-- We insert a bucket record for 'daily-snaps' if not exists.
insert into storage.buckets (id, name, public)
values ('daily-snaps', 'daily-snaps', false)
on conflict (id) do nothing;

-- Storage RLS Policies for daily-snaps bucket
create policy "couple_daily_snaps_upload" on storage.objects for insert
  with check (
    bucket_id = 'daily-snaps'
    and (storage.foldername(name))[1] = current_couple_id()::text
  );

create policy "couple_daily_snaps_read" on storage.objects for select
  using (
    bucket_id = 'daily-snaps'
    and (storage.foldername(name))[1] = current_couple_id()::text
  );

create policy "couple_daily_snaps_delete" on storage.objects for delete
  using (
    bucket_id = 'daily-snaps'
    and (storage.foldername(name))[1] = current_couple_id()::text
  );
