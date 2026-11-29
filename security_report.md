# Security Assessment & RLS Audit: RelationOS

This report details critical design, logic, and access control vulnerabilities identified in the database schema and authentication architecture. Because this platform utilizes a direct-to-database client architecture (Supabase JS client running with the `anon` key), the Row-Level Security (RLS) policies constitute the primary security boundary.

---

## 1. Profile Hijacking (OWASP A01:2021 — Broken Access Control)

### Vulnerability

The profile update policy allows users to update any column in their own profile, including `couple_id`:

```sql
create policy "update self" on profiles for update using (id = auth.uid());
```

Because authorization on couple-scoped data is derived from `current_couple_id()`:

```sql
create or replace function current_couple_id()
returns uuid language sql stable security definer as $$
  select couple_id from profiles where id = auth.uid();
$$;
```

An attacker can change their profile's `couple_id` to any target couple's UUID, immediately gaining read and write access to that couple's `wishlist`, `calendar_items`, `memories`, and other private datasets.

### Remediation

Restrict updates to the `couple_id` field via RLS `WITH CHECK` clauses. Force couple link updates to go through authorized edge functions or security-definer RPCs.

```sql
drop policy "update self" on profiles;
create policy "update self" on profiles for update
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and (couple_id is not distinct from (select couple_id from profiles where id = auth.uid()))
  );
```

_ponytail: If pairing state changes bypass this RLS restriction, verify they occur inside a transaction that checks current pairing status._

---

## 2. Direct Write to Derived Wishlist (OWASP A01:2021 — Broken Object Level Authorization)

### Vulnerability

The specification notes the `wishlist` is derived via the `handle_swipe_match` trigger:

```sql
create trigger trg_swipe_match after insert on swipes
  for each row execute function handle_swipe_match();
```

However, the RLS policy permits full client-side write access to the table:

```sql
create policy "couple wishlist" on wishlist for all
  using (couple_id = current_couple_id())
  with check (couple_id = current_couple_id());
```

This permits any client to manually execute `INSERT` or `DELETE` statements on `wishlist`, completely bypassing the mutual matching swipe logic.

### Remediation

Change the client policy to read-only (`SELECT`).

```sql
drop policy "couple wishlist" on wishlist;
create policy "read couple wishlist" on wishlist for select
  using (couple_id = current_couple_id());
```

---

## 3. Concurrent Active Couples (Business Logic Flaw)

### Vulnerability

The `couples` table establishes mapping but lacks database-level checks to prevent a user profile from being linked to multiple active couples at the same time:

```sql
create table couples (
  id          uuid primary key default gen_random_uuid(),
  user_a_id   uuid not null references profiles(id) on delete cascade,
  user_b_id   uuid references profiles(id) on delete set null,
  status      couple_status not null default 'pending',
  ...
);
```

This allows data pollution where a single user is part of multiple couples, creating race conditions and routing errors in `current_couple_id()`.

### Remediation

Add partial unique indexes to guarantee a user is present in at most one active couple.

```sql
create unique index unique_active_user_a on couples(user_a_id) where (status = 'active');
create unique index unique_active_user_b on couples(user_b_id) where (status = 'active');
```

---

## 4. Invite Code Brute-Forcing (OWASP A02:2021 — Cryptographic Failures)

### Vulnerability

The default schema provides invite codes with a 7-day expiration window:

```sql
expires_at  timestamptz not null default (now() + interval '7 days')
```

If the system uses short, user-friendly codes (e.g. 6-digit numeric), the 7-day window is highly vulnerable to brute-force enumerations.

### Remediation

Shorten the invite code lifecycle and implement verification via a rate-limited security-definer RPC function.

```sql
-- Shorten lifecycle
alter table invite_codes alter column expires_at set default (now() + interval '15 minutes');

-- Secure verification logic
create or replace function verify_pairing_code(input_code text)
returns uuid language plpgsql security definer as $$
declare
  v_couple_id uuid;
begin
  select couple_id into v_couple_id
  from invite_codes
  where code = input_code
    and expires_at > now()
    and used_at is null;

  if v_couple_id is null then
    raise exception 'Invalid or expired code';
  end if;

  update invite_codes set used_at = now() where code = input_code;
  return v_couple_id;
end $$;
```

_ponytail: Implement endpoint rate-limiting (e.g., maximum 5 attempts per user per minute) on this RPC in the Supabase API Gateway._

---

## 5. Storage Path Traversal & Missing RLS (OWASP A05:2021 — Security Misconfiguration)

### Vulnerability

Media uploads to the `memory-media` bucket are private but path-level RLS validation is missing or relies on client-side routing. Attackers could guess or iterate path keys (UUIDs) to retrieve partner media.

### Remediation

Secure bucket objects based on the active couple context.

```sql
create policy "couple storage read" on storage.objects for select to authenticated
using (
  bucket_id = 'memory-media'
  and (storage.foldername(name))[1] = current_couple_id()::text
);
```

_ponytail: Deliver media content to clients strictly via signed URLs with a short-lived (e.g. 5-minute) TTL._

---

## Implementation Checklist

- [ ] Implement database-level migrations (`supabase/migrations/*.sql`) for updated RLS policies.
- [ ] Configure `pgTAP` or database integration tests to verify RLS isolation under different user roles.
- [ ] Reconfigure the Supabase JS client auth persistence hooks to handle token expiry safely without caching stale profile attributes.
