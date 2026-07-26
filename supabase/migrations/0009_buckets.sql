-- 0009_buckets.sql
-- Create storage buckets and policies for daily-snaps and memory-media

-- 1. Create storage buckets
insert into storage.buckets (id, name, public)
values
  ('daily-snaps', 'daily-snaps', false),
  ('memory-media', 'memory-media', false)
on conflict (id) do nothing;



-- 3. RLS Policy: Allow couple members to read/write files in their couple's folder
create policy "couple_bucket_access" on storage.objects for all
using (
  bucket_id in ('daily-snaps', 'memory-media')
  and (storage.foldername(name))[1]::uuid in (
    select id from couples
    where user_a_id = auth.uid() or user_b_id = auth.uid()
  )
)
with check (
  bucket_id in ('daily-snaps', 'memory-media')
  and (storage.foldername(name))[1]::uuid in (
    select id from couples
    where user_a_id = auth.uid() or user_b_id = auth.uid()
  )
);
