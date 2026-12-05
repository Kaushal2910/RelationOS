# Release checklist — staging to production

One pass through this file, top to bottom, per environment. Steps 1–3 build the
staging backend; step 4 is the regression that has to pass before anything is
promoted; step 5 is go-live. Every step links the detailed doc that owns it —
this file only fixes the ORDER, because several steps silently no-op if a
prerequisite is missing.

Legend: **[pre]** = one-time prerequisite, **[stage]** = staging only,
**[prod]** = production only, **[both]** = do in both environments.

- [ ] Before you start: **pause CI** (already the state of `main` — automatic
      `push`/`pull_request` triggers are commented out in
      `.github/workflows/ci.yml`; only `workflow_dispatch` runs). Un-pause in
      step 5.6.

---

## 1. Staging backend

### 1.1 Project + link `[pre] [stage]`

- [ ] Create the staging Supabase project (separate org/project from production;
      the free tier is fine — nothing here needs production parity).
- [ ] `supabase link --project-ref <staging-ref>`
- [ ] Copy the project's URL + publishable key now; step 3.1 needs them.

### 1.2 Schema `[pre] [stage]`

- [ ] `supabase db push` — applies all migrations through **0027** (26 files;
      0025 was folded into 0026). Confirm the final migration in the output is
      `0027_content_reports_and_blocks` and that no migration reports `skipped`
      except ones already applied.
- [ ] `supabase db lint --linked --level error --fail-on error` — must be clean.
- [ ] Seed nothing by hand: `supabase/seed/seed_all_places.sql` is local-only.
      Staging venues come from step 2.2.

### 1.3 Extensions `[pre] [both]`

- [ ] SQL editor: `create extension if not exists pg_net;`, `create extension if
not exists pg_cron;`, `create extension if not exists supabase_vault;`
- [ ] `select * from cron.job;` — empty is expected on first run. Jobs appear in
      1.5.

### 1.4 Edge Function secrets `[both]`

- [ ] Generate both secrets once: `openssl rand -hex 32` (two separate values).
- [ ] `supabase secrets set GC_WEBHOOK_SECRET=<gc-value> --project-ref <ref>`
- [ ] `supabase secrets set PUSH_WEBHOOK_SECRET=<push-value> --project-ref <ref>`
- [ ] Do **not** set `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` — the platform
      injects them.

### 1.5 Vault secrets `[both]`

Run in the SQL editor of the same project (values from 1.4):

- [ ] `select vault.create_secret('https://<ref>.supabase.co/functions/v1',
'EDGE_FUNCTIONS_BASE_URL', 'pg_cron/pg_net base URL');` (no trailing slash)
- [ ] `select vault.create_secret('<gc-value>', 'GC_WEBHOOK_SECRET',
'storage-gc X-Internal-Secret');`
- [ ] `select vault.create_secret('<push-value>', 'PUSH_WEBHOOK_SECRET',
'push-dispatch X-Internal-Secret');`
- [ ] Verify: `select name from vault.secrets;` → 3 rows, no plaintext in git.

### 1.6 Re-run the scheduling migrations `[both]`

`0025` (cron) and `0026` (push triggers) only schedule themselves when the Vault
secrets already exist, and here they do not yet:

- [ ] Paste the whole of `supabase/migrations/0025_cron_gc_and_storage_cleanup.sql`
      into the SQL editor and run it (idempotent — it drops each job by name first).
- [ ] Same for `0026_push_notifications_and_consent_columns.sql`.
- [ ] Verify: `select jobname, schedule from cron.job;` → `expire-wishlist-daily`,
      `storage-gc-hourly`.

### 1.7 Deploy the functions `[both]`

`storage-gc` and `delete-account` arrive with the storage-tiering PR; if the
branch is not merged yet, cherry-pick them first.

- [ ] `supabase functions deploy storage-gc --project-ref <ref>`
- [ ] `supabase functions deploy delete-account --project-ref <ref>`
- [ ] `supabase functions deploy push-dispatch --project-ref <ref>`
- [ ] Smoke-test one call each with the shared secret header:
      `curl -i -X POST 'https://<ref>.supabase.co/functions/v1/storage-gc'
-H "X-Internal-Secret: <gc-value>"` → 200, not 401.

### 1.8 Auth hardening `[both]`

Dashboard → Authentication:

- [ ] Enable hCaptcha and set the secret.
- [ ] Rate limits: sign-in 30/hour per IP, sign-up 10/hour, OTP 5/hour,
      token refresh 150/5min, email 30/hour. Keep "confirm email" ON.
- [ ] Redirect allowlist: `relationos://**` plus `https://relationos.app/**`.

Reference: [`docs/r2-storage-setup.md`](r2-storage-setup.md) §3 (Vault),
[`docs/push-setup.md`](push-setup.md) §3 (secrets, `pg_net`, deploy).

---

## 2. Cloudflare R2 + venue seeding

### 2.1 Buckets `[pre] [stage]`

- [ ] Create `relationos-places` → storage class **Standard**. Hot path: read on
      every deck/feed scroll, served through `EXPO_PUBLIC_CDN_URL`.
- [ ] Create `memory-media` → Standard, then apply `infra/r2-lifecycle.json`:
      `npx wrangler r2 bucket lifecycle add memory-media --id
memory-media-to-infrequent-access --transition-days 90 --storage-class
InfrequentAccess`
- [ ] **Do not** put a lifecycle rule on `relationos-places`: IA bills
      retrieval per read and a 128 KB minimum object size, and the 400px cards
      are 20–40 KB.
- [ ] Public access: custom domain `cdn.relationos.app` on `relationos-places`
      only; `memory-media` stays private behind signed URLs.

### 2.2 Seed the catalog `[stage]`

Credentials in the shell only, never in the repo:

- [ ] `export R2_ENDPOINT=... R2_BUCKET=relationos-places R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...`
- [ ] Dry run first: `docker compose --profile tools run --rm venue-loader
--city=pune --target=staging --dataset=datasets/pune.json --dry-run`
- [ ] Real run: same command without `--dry-run`, plus `--images-dir=/assets`
      and `SUPABASE_DB_URL` pointing at the staging project, so rows and objects
      land together.
- [ ] Spot-check: 41 rows on `places` for Pune, `cover_url` like
      `places/pune/<slug>/cover.webp` (relative keys, no scheme), and
      `select count(*) from place_images where url like 'places/%';` → 158.

Reference: [`docs/r2-storage-setup.md`](r2-storage-setup.md) §1–2,
[`docs/venue-loader.md`](venue-loader.md) §6. The loader never creates buckets
outside `--target=local` (`bucket_missing` if you skip 2.1).

---

## 3. EAS + push credentials

### 3.1 Environment variables `[pre] [stage]`

- [ ] `eas env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL
--value "https://<staging-ref>.supabase.co" --visibility plaintext`
- [ ] `eas env:create --environment preview --name EXPO_PUBLIC_SUPABASE_KEY
--value "sb_publishable_<staging-key>" --visibility plaintext`
- [ ] `eas env:create --environment preview --name EXPO_PUBLIC_CDN_URL
--value "https://cdn.relationos.app" --visibility plaintext`
- [ ] Mirror the same three under `development` (a dev client against staging is
      what step 4 uses).

### 3.2 Push credentials `[pre] [stage]`

- [ ] `eas env:create --environment preview --name GOOGLE_SERVICES_JSON --type
file --value ./google-services.json --visibility secret`
- [ ] `eas credentials --platform ios` → upload the APNs `.p8` with its Key ID and
      Team ID (production + development).

### 3.3 Build `[stage]`

- [ ] `eas build --profile preview --platform android` (APK, installable)
- [ ] `eas build --profile preview --platform ios` if an iOS device is in scope
      (TestFlight build; internal distribution needs the device UDID).

Reference: [`docs/eas-setup.md`](eas-setup.md) §2–3,
[`docs/push-setup.md`](push-setup.md) §1–2.

---

## 4. Physical-device staging regression

Two devices, one throwaway couple, on the preview builds. Every box is a real
check, not a code review.

### Onboarding

- [ ] Fresh install → welcome → sign up. A birth date under 18 is refused with the
      "adults only" message and does not stamp `onboarded_at`.
- [ ] Completing onboarding writes `age_verified_at`, `terms_accepted_at`,
      `privacy_accepted_at`, `content_guidelines_accepted_at` and
      `terms_version = '2026-02-14'` in ONE row update (check in the dashboard).
- [ ] All four consent boxes are required; unchecking one blocks submit.
- [ ] The three legal links open in the in-app browser and the pages render.

### Solo loop

- [ ] City picker lists seeded cities; picking Pune loads a deck.
- [ ] GPS mode loads a deck without a city.
- [ ] Swipe/like/pass work; a like lands on the Wishlist.

### Paired loop

- [ ] Device B redeems A's invite code → `PairSummaryOverlay` appears once, never
      again on relaunch.
- [ ] Mutual like on the same place raises `MatchOverlay` on both devices.
- [ ] Daily Snap: send with View Once → recipient shows it, caption visible,
      screenshot is blocked, `daily_snaps` row consumes and the streak increments
      by exactly 1.
- [ ] Snap image is fetched with `cachePolicy="none"` (airplane-mode reopen shows
      it fails to re-fetch rather than a cached copy).
- [ ] A personal memory created while paired stays solo-scoped (partner cannot
      see it in Memories).
- [ ] Unpair → both fall back to solo within a second; couple rows survive with
      `purge_after` 30 days out.
- [ ] Re-pair inside the window → the archive restores (memories, plans) and
      `purge_after` is cleared.
- [ ] Report & Block from the partner card with a reason → partner is blocked,
      both are unpaired, `content_reports` has the row.
- [ ] Re-pair attempt while blocked returns "blocked" copy on both directions;
      unblocking restores pairing.

### Push + deletion

- [ ] Partner action (snap / plan / match) delivers a push to the other device in
      foreground, background and terminated state.
- [ ] Tapping the push deep-links to the right screen; a malformed payload falls
      back to home.
- [ ] Delete Account on the throwaway solo account: type `DELETE` → app signs out,
      `auth.users` row gone, storage objects gone, surviving partner untouched.

### Edge-to-edge (Android 15+)

- [ ] Tab bar sits above the gesture bar; labels are not clipped in 3-button nav.
- [ ] Match overlay and pair-summary buttons clear both system bars.
- [ ] iOS-style date/time sheet: "Done" clears the home indicator.
- [ ] Snap preview header and send button clear the notch and gesture bar.
- [ ] Report sheet's Cancel/Submit clear the gesture bar.
- [ ] No double gap anywhere (a `SafeAreaView` plus inset padding would show one).

---

## 5. Production go-live

### 5.1 Legal pages `[pre] [prod]`

- [ ] Host all four pages from `docs/legal/`: `privacy-policy.html`,
      `terms-of-service.html`, `community-guidelines.html`,
      **`delete-account.html`**.
- [ ] `curl -o /dev/null -s -w '%{http_code}\n'` each of the four URLs in
      `lib/legal.ts` → **200**, publicly, no login, HTTPS.
- [ ] Tapping each link in the app opens the matching page.

### 5.2 Production backend `[prod]`

- [ ] Repeat steps 1.1–1.8 against the production project with **new** secrets
      (never reuse staging values) and the production `lead` service role for
      `db push`.
- [ ] `eas env:create --environment production ...` for the three
      `EXPO_PUBLIC_*` values + `GOOGLE_SERVICES_JSON`, and the production APNs
      `.p8`.

### 5.3 Store forms `[prod]`

- [ ] Fill Play Data Safety, content rating, Apple privacy labels, age rating and
      reviewer accounts from [`docs/store-submission.md`](store-submission.md).
- [ ] Screenshots at every required size, captured with the reviewer couple.

### 5.4 Build `[prod]`

- [ ] `eas build --profile production` (AAB + IPA, `autoIncrement` handles build
      numbers).

### 5.5 Rollout

- [ ] Play: **Internal testing** → **Closed testing**, ≥12 testers opted in
      continuously for **14 days** (personal Play developer accounts only) →
      Production.
- [ ] App Store: TestFlight → submit for review → phased release.

### 5.6 Un-pause CI `[prod]`

- [ ] In `.github/workflows/ci.yml`, uncomment the `pull_request:` / `push:`
      blocks and drop the `TODO(launch)` comment.
- [ ] Leave the `changes` job's `if: github.event_name != 'workflow_dispatch'` and
      the `always() && (...)` guards as they are — they stay correct on the
      automatic triggers, and they keep manual runs working.
- [ ] Commit and push; confirm one green run on the next PR.
- [ ] Re-check that `scope` inputs still cover all|quality|db|security.

Reference: [`docs/store-submission.md`](store-submission.md) §0 and §5.
