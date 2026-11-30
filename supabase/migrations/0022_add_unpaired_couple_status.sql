-- 0022_add_unpaired_couple_status.sql
--
-- Adds the `unpaired` lifecycle state used by the 30-day unpair retention
-- window (0023). It lives in its own migration on purpose: PostgreSQL refuses
-- to use an enum value in the same transaction that added it (SQLSTATE 55P04),
-- and 0023 references 'unpaired' from triggers, policies and RPCs.

alter type public.couple_status add value if not exists 'unpaired';
