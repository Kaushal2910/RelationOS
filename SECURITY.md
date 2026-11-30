# Security — RelationOS

Operational security reference for the app: what is enforced in code, what must be
tuned in the Supabase dashboard, and how to verify the posture after changes.

## Auth rate limiting (Supabase dashboard — must be confirmed by hand)

Supabase Auth enforces rate limits **server-side** — they cannot be set from client
code. Configure them in:

> Supabase Dashboard → Authentication → Rate Limits

Recommended values for this app:

| Setting              | Default             | Suggested     | Notes                                       |
| -------------------- | ------------------- | ------------- | ------------------------------------------- |
| **Sign-up**          | 60 requests / hour  | 60 / hr       | Per IP + email address.                     |
| **Sign-in**          | 30 requests / hour  | 30 / hr       | Per IP + email address.                     |
| **Token refresh**    | 150 requests / hour | leave default | Refresh-token rotation is already in place. |
| **Magic link / OTP** | 10 requests / hour  | leave default | Not currently used by the app.              |

These defaults are fine for launch. If brute-force attempts are observed, lower the
sign-in limit to 15/hr — but be aware aggressive tuning can lock out users behind
shared NAT IPs (e.g. office/college wifi).

Additional server-side brute-force protection already implemented in this codebase:

- **`redeem_invite_code`** (pairing) — per-user `redeem_attempts` ledger, max **5
  attempts per rolling minute**; further attempts return a `rate_limited` error that
  the client maps to friendly copy (`lib/pairing.ts`, migration `0019`).
- **Supabase Auth itself** — login/signup/OTP all rate-limited by the dashboard
  settings above.

## Application security posture

### Client side

- **Token storage** — the Supabase auth session is stored via `lib/sessionStorage.ts`:
  `expo-secure-store` (Keychain/Keystore) on native with byte-aware chunking for
  Android's 2 KB per-item limit; falls back to AsyncStorage on native if SecureStore
  is unavailable, and uses AsyncStorage/localStorage on web. Legacy plaintext
  sessions are migrated to SecureStore on first boot. **Do not move sessions back to
  plaintext AsyncStorage.**
- **Logout hygiene** — `signOut()` clears the React Query cache and resets the
  `discovery` / `pairSummary` stores so shared devices don't serve the previous
  user's cached data.
- **PII redaction** — `lib/logger.ts` redacts email/phone/token-like strings before
  writing logs.
- **Env key guard** — `lib/env.ts` refuses to boot with placeholder Supabase keys.

### Server side (Postgres / RLS)

- **RLS is enabled on every user table** with `created_by`-scoped or `couple_id`-scoped
  policies (migrations 0012/0015/0016). Verify with
  `select * from get_advisors('security')` (empty result = clean).
- **`created_by` is immutable** after insert — attribution spoofing and cross-scope
  row injection are blocked by trigger + `with check` (0016).
- **Wishlist has no INSERT policy** — rows are written only by definer triggers/RPCs
  (deny-by-default).
- **RPCs are locked down** (0019): `PUBLIC`/`anon` execute revoked on all
  security-definer functions; only `authenticated` (and `service_role`) can call them.
- **IDOR guards** — `get_deck_for_user` requires `p_user_id = auth.uid()`;
  `get_unlogged_past_calendar_item` requires the caller's own `current_couple_id()`.
- **Storage** — uploads are scoped to `${ownerId}/…` folders (couple id when paired,
  user id when solo); avatar writes are scoped to the caller's own user folder (0016).
- **Session tokens** in network traffic are HTTPS-only (Supabase endpoint).

## Verifying after changes

```bash
# Typescript + tests
npx tsc --noEmit
npm test

# SQL: RPC execute grants must NOT include PUBLIC/anon (empty result = locked down)
select p.proname, g.grantee
from pg_proc p
join information_schema.routine_privileges g on g.routine_name = p.proname
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('get_deck_for_user','redeem_invite_code','get_wishlist_for_user',
                    'merge_solo_data_on_pair','get_unlogged_past_calendar_item',
                    'expire_old_wishlist','current_couple_id')
  and g.grantee in ('PUBLIC','anon');

# RLS advisor
select * from get_advisors('security');
```

## Related

- `security_report.md` — the original pre-launch security audit that surfaced the
  findings fixed in migrations 0019 and the client hardening pass.
- `supabase/migrations/` — every security-relevant migration (0012, 0015, 0016, 0019).
- `info.csv` — the full audit log with status per finding.
