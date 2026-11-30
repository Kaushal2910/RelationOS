# MANUAL_TASKS.md — Tasks an Agent Cannot Do

Everything below requires a human: a dashboard, an account, a device, an app-store
listing, DNS, or legal review. Each task lists exact steps, where to click, and its
dependency status.

**Legend**

- 🔴 **BLOCKING** — must happen before other work can proceed (nothing else moves until it's done)
- 🟡 **SOON** — needed before a specific downstream step (noted per task)
- 🟢 **END-OF-DAY** — safe to do at the end; nothing depends on it

---

## The ONE thing to do before anything else

> ### 🔴 1. Rebuild the dev client
>
> The installed dev build is **stale** — it lacks the native modules added after
> the last build: `expo-linear-gradient` (avatar halo) and `expo-secure-store`
> (session storage). Every on-device
> verification below (unpair test, notification testing, regression of this
> audit's fixes, app-store screenshots) depends on a rebuilt client. An OTA
> reload will NOT pick up native modules — a rebuild is mandatory.

---

## Build & Device

### 🔴 1. Rebuild the dev client

1. Terminal (project root): `eas build --profile development --platform android` (repeat for iOS, or `npx expo run:android` with a device attached).
2. Wait for the EAS cloud build to finish (≈10–20 min), install the new dev build on the device.
3. **Verify after install:** the Profile avatar shows the gradient halo.
4. Do this again after ANY future native-module install.

### 🟡 2. Push-notification credentials (needed BEFORE implementing the notifications feature)

1. Android: Firebase console → create project → add Android app `com.relationos.app` → download `google-services.json` into the repo root (then commit a config-plugin step for `expo-notifications`).
2. iOS: Apple Developer → create an APNs key (.p8, Key ID, Team ID).
3. Terminal: `eas credentials` → "Push Notifications" → upload/register the FCM Server Key + APNs key.
4. Verify with `expo push:send` to a test device token (once the app registers one — the feature itself is unbuilt; see info.csv "Notifications: zero implementation").

---

## Supabase (dashboard)

### 🟡 3. Verify migrations + RLS status (2 minutes, after any `supabase db push`)

1. Supabase Dashboard → SQL Editor, run:
   ```sql
   select proname from pg_proc where proname in
     ('get_deck_for_user','redeem_invite_code','get_unlogged_past_calendar_item','unpair_me');  -- expect 3-4 rows
   select * from get_advisors('security');  -- expect empty
   ```
2. Confirm 0019's rate-limit table exists: `select count(*) from redeem_attempts;`

### 🟡 4. Auth rate limits (recommended before GA; not blocking dev)

1. Supabase Dashboard → **Authentication → Rate Limits**.
2. Confirm (or set): Sign-up **60/hour**, Sign-in **30/hour** per IP+email. Lower sign-in to 15/hr only if brute-force is observed (watch shared-NAT lockouts).

### 🟢 5. Enable hCaptcha on signup (defense-in-depth against bot signups)

1. https://www.hcaptcha.com → create a site key + secret.
2. Supabase Dashboard → **Authentication → Providers → hCaptcha** → enable, paste keys.
3. Requires a small client change later (pass the captcha token to `signUp`) — note this in the auth code when implemented.

### 🟢 6. Enable pg_cron (optional — improves the wishlist 14-day sweep)

1. Supabase Dashboard → **Database → Extensions** → enable `pg_cron`.
2. Confirm the job scheduled by 0018: `select jobname from cron.job;` → `expire-wishlist-daily`.
3. Without it, the read-path purge still enforces the 14-day rule (just less efficiently).

### 🟡 7. Tighten CORS (needed before the web export goes live)

1. Supabase Dashboard → **Project Settings → API → CORS (Access Control)**.
2. Replace the default `*` with your deployed web origin(s), e.g. `https://relationos.app`.

### 🟢 7b. Server-side upload enforcement (after the client-side 10MB cap)

The client now rejects >10MB uploads, but that is bypassable. To harden:

1. **Storage limits** — Supabase Dashboard → **Storage → Buckets** → set a size limit per bucket if available (as of writing, per-request size limits need an edge function).
2. **Edge function** (recommended): an `upload` edge function that checks `Content-Length` (≤10MB) and **magic bytes** (JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF…WEBP`, HEIC) before writing to the bucket — reject polyglots/spoofed MIME.
3. This is the server half of the "Upload abuse" finding (client half is done).

### 🟢 7c. Sweep pre-fix orphaned storage files

Before 0020, fully-viewed snaps and old avatars were never deleted, so orphaned files exist in `daily-snaps` and `avatars`. Cleanup options (pick one):

1. **Manual**: Supabase Dashboard → **Storage** → browse `daily-snaps`/`avatars` → delete objects whose `daily_snaps` row is `deleted_at not null` or missing (cross-check via SQL Editor).
2. **Edge function**: list objects older than 30 days with no matching active row and delete them.
3. Alternatively apply an **S3 lifecycle rule** on the project's storage bucket (via AWS console for the Supabase-managed bucket) to expire old snap objects.

---

## Web export hosting

### 🟢 8. Domain + hosting (only when shipping the web build)

1. Register/point a domain (e.g. `relationos.app`) at your DNS provider.
2. Host the static export (Vercel/Netlify/Cloudflare Pages) → connect the repo → set `NODE_ENV`-style build env (`EXPO_PUBLIC_*`).
3. Add security headers (CSP, `X-Content-Type-Options`, `Referrer-Policy`) in the host's config.
4. Update the Supabase CORS allowlist (task 8) with the live origin.

---

## App stores

### 🟢 9. App store assets + listings (needed ~1-2 weeks before submission)

1. **Screenshots** (after the dev-client rebuild, from a real device): Discover deck, Match overlay, Calendar, Memory detail, Profile.
2. **Icon + splash**: `assets/icon.png`, `android-icon-foreground.png`, `monochrome.png`, `splash-icon.png` — verify against current brand.
3. **Privacy labels (Apple)** — App Store Connect → App → Privacy: data collected and linked to identity: **Email, Name, Photos, Precise Location** (place-detail maps), Purchase History (none), Identifiers (UUID).
4. **Data Safety (Google Play)** — Play Console → Policy → Data Safety: mirror the same list.
5. **Age rating / content rating**: minimal (user-generated photos; no mature content planned).
6. **TestFlight + Internal Testing** accounts for the beta cohort.

### 🟢 10. App account + legal review (before public submission)

1. **Privacy Policy** — must state: Supabase (hosting/auth/storage), email/name/photo collection, account deletion path (there is no in-app delete flow yet — see info.csv "Account deletion").
2. **Terms of Service** — user-generated content rules, no-guarantee of matches, disclaimer.
3. **Cookie/consent on web** — the web export uses localStorage (not cookies), but a consent/notice line is still recommended for GDPR/CCPA (inform users data stays on-device/secure store).

---

## After-the-fact verifications (requires a rebuilt client + the pending fixes)

### 🔴 11. On-device regression of the audit's criticals (after the dev-client rebuild)

Migration 0020 + the client fixes are implemented — these now verify behavior end-to-end:

1. **Unpair:** pair two test accounts → Profile → "Unpair Connection" → confirm → **both** devices must land back on solo (was RLS-blocked; now goes through `unpair_me()` RPC).
2. **Live unpair bounce:** while paired, one device unpaips → the other must bounce to solo within seconds (was dead — `profiles` is now published with `(id, couple_id)`).
3. **Delete account:** Profile → Delete Account → type `DELETE` → account gone; partner account untouched; shared partner-authored rows still visible to the partner; re-login fails for the deleted account.
4. **Snap full-view:** view a "view once" snap → file should disappear from the `daily-snaps` bucket (hard delete).
5. **Airplane-mode:** open Discover/Calendar → error states with Retry, no crash; background/foreground the app → no white screen (splash timeout path).
6. **Double-device:** same account on two phones → swipe on A → B's deck stays stale today (documented) — confirm the alert on the duplicate-swipe side.

---

## Dependency summary

| #   | Task                           | Blocks                    | Safe to defer until      |
| --- | ------------------------------ | ------------------------- | ------------------------ |
| 1   | Dev-client rebuild             | ALL on-device work        | —                        |
| 2   | Push credentials               | Notifications feature     | Feature build start      |
| 3   | Migration/RLS check            | Trust in DB state         | Now (2 min)              |
| 4   | Auth rate limits               | GA                        | GA                       |
| 5   | hCaptcha                       | Signup hardening          | GA                       |
| 6   | pg_cron                        | Wishlist sweep efficiency | Any time                 |
| 7   | CORS                           | Web launch                | Web launch               |
| 7b  | Server-side upload enforcement | Upload hardening          | GA                       |
| 7c  | Orphaned-file sweep            | Storage cost              | Before GA                |
| 8   | Domain/hosting                 | Web launch                | Web launch               |
| 9   | Store assets                   | Store submission          | Submission minus 1-2 wks |
| 10  | Legal                          | Store submission          | Submission minus 1-2 wks |
| 11  | On-device regressions          | Ship confidence           | After fixes + rebuild    |

**Generated 2026-08-09 alongside the UX/Cost/Hacker audit (info.csv).**
