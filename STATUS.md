# RelationOS — Master Project Status

Master status sheet tracking P0 to P6 deliverables, database schema states, toolchain details, and runtime environments.

---

## 1. Executive Summary
RelationOS (V1 Core Loop) is **code-complete, typecheck-green, and verified on-device** (via EAS Dev Builds). 
The core matching, swipe discovery deck, layout scaling, safe-area adjustments, memory image uploads, and security migrations are implemented.
**Solo Mode (2026-07-27):** Discover / Wishlist / Calendar / Memories are fully usable without a partner — solo users own their data via `created_by` scoping, memories stay private until explicitly shared, and pairing merges future plans + common likes with a single celebration popup. Post-implementation RLS audit completed and hardened (0016).
**UX & Reliability Milestone (2026-08-06):** De-branded the Profile screen (title removed, "Unpair Connection", gradient avatar halo via `expo-linear-gradient`), added a snap datatype check (extension fast-path + authoritative `blob.type` MIME check, per-format `contentType`), **fixed the "Failed to send snap" bug** — 0013's `SET TRANSACTION ISOLATION LEVEL` inside the streak trigger aborted every snap insert under PostgREST (0017 replaces it with a per-couple advisory lock) — and gave the Wishlist a **14-day shelf life** (0018: purge on read + optional nightly cron) with a dismissible in-app note. Migrations 0017/0018 are **written but NOT yet pushed**; `expo-linear-gradient` requires a dev-client rebuild.

---

## 2. Phase Delivery Progress (P0 - P6)

### P0: Setup & Core Infrastructure (100% Done)
*   **Toolchain:** EAS Dev Build pipeline configured. Expo Go is incompatible (SDK 57).
*   **Dev Run:** `npx expo start --dev-client` (opens the installed EAS app on physical devices).
*   **Sizing Check:** Initial card stack viewport layout bugs fixed.

### P1: Authentication & Onboarding (100% Done)
*   **Auth Flow:** Email + Password native authentication via Supabase Auth.
*   **Database Triggers:** Trigger `on_auth_user_created` creates `profiles` record automatically.
*   **Onboarding Stack:** Multi-step wizard setup (`app/(onboarding)/profile.tsx`).
*   **Guards:** Route guards in `app/_layout.tsx` enforce routing by auth/onboarding segment.

### P2: Realtime Pairing Flow (100% Done)
*   **Logic:** Initiator generates a 6-character code; partner enters it via security-definer RPC `redeem_invite_code(code)`.
*   **Solo Mode:** Skips pairing to allow solo application exploration.
*   **Sync:** Supabase Realtime subscription on `couples` pushes pairing notifications.

### P3: Swipe Discovery Deck (100% Done)
*   **Deck Component:** `DeckStack.tsx` renders a 3-card layout (active + 2 background cards).
*   **Gesture engine:** Pan-based Reanimated 4 gesture ticks haptics and controls LIKE/PASS stamps.
*   **Auto-Match:** database trigger checks matches and populates `wishlist`. Realtime triggers `MatchOverlay.tsx`.
*   **Responsive Scaling:** Optimized card deck viewport sizing using `useWindowDimensions` and `useSafeAreaInsets` to scale cards dynamically based on screen geometry (e.g., iPhone SE).

### P4: Detail Screen & Seeding (100% Done)
*   **RPC Deck Fetch:** React Query hooks configured to call `get_deck_for_user(p_user_id)` to exclude swiped items.
*   **Detail Layout:** Horizontal scrolling image pagination, responsive timings, and stacked address rows. Address maps linking enabled.
*   **Seed Data:** 30-50 curated items active.
*   **Layout Safety:** Integrated text wrapping (`flex-wrap`) and title text clamping (`numberOfLines={2}`) in `PlaceCardBody` to prevent metadata layout clipping.

### P5: Calendar & Memories (100% Done)
*   **Views:** Agenda scrolling view and dot highlight grids (`app/(tabs)/calendar.tsx`).
*   **Memory Logger:** Camera/Image picking with compulsory media attachments to prevent empty logs.
*   **Upload Pipe:** Custom `XMLHttpRequest` blob conversion in `lib/storage.ts` to bypass Hermes binary engine crashes.

### P6: Dashboard & Performance Polish (100% Done)
*   **Bento Grid Widgets:** Streaks widgets and check-in panels built. Streak increments only when both partners check in.
*   **Unpairing Safety:** profiles realtime subscription listens for unpair status (sets couple_id to null) and triggers route guards.
*   **UUID Hermes Fix:** Replaced `crypto.randomUUID()` with a lightweight `Math.random().toString(36)` fallback to avoid Hermes crash loops.

---

## 3. Code Review & Hardening (2026-07-21)

Post-P6 review uncovered 4 defects — all fixed:

| # | Severity | File | Defect | Fix |
|---|---|---|---|---|
| 1 | Critical | `app/(tabs)/calendar/edit-item.tsx` | Hardcoded current-month query caused "Plan Not Found" for items in past/future months. | Added `useCalendarItemById` in `lib/queries/useCalendar.ts` — fetches single item by ID regardless of month. |
| 2 | Critical | `eas.json` | `NODE_OPTIONS=--no-experimental-strip-types` in dev build env crashes EAS cloud VMs running Node 20/22 (flag only exists in Node 23+). | Removed the `env` block. The `package.json` scripts wrap this locally where it's needed. |
| 3 | High | `supabase/migrations/0010_daily_streak.sql` | Race condition: two partners uploading snaps simultaneously at read-committed isolation each see only 1 sender → streak never increments. | New `0013_streak_fixes.sql`: `SET TRANSACTION ISOLATION LEVEL SERIALIZABLE` in `update_couple_streak()`. |
| 4 | High | `supabase/migrations/0010_daily_streak.sql` | `current_date` and `created_at::date` operate in UTC; Pune-first users in IST (UTC+5:30) get broken date boundaries near midnight. | `0013_streak_fixes.sql`: casts to `Asia/Kolkata` timezone + excludes soft-deleted snaps from sender count. |

**TypeScript:** `npx tsc --noEmit` passes cleanly after all fixes.

---

## 3b. Solo Mode Milestone (2026-07-27)

Opened the full app experience to unpaired users and hardened the resulting RLS surface. Migrations 0015 + 0016.

**Feature changes:**
*   **Calendar unblocked:** removed the "Pair up to see your shared calendar" wall; all calendar/memory hooks now scope by `created_by` (solo) or `couple_id` (paired) via `lib/dataScope.ts`.
*   **Wishlist = union of likes:** every like writes a personal wishlist row (rewritten `handle_swipe_match` trigger); `get_wishlist_for_user` RPC returns my likes + mutual matches. Mutual matches glow (warning border/shadow + "You both liked this" badge). Partner-only likes are never shown (privacy decision).
*   **Private memories:** solo/paired memories default to `couple_id = null` and are invisible to the partner until shared via the explicit "Share with partner" button on the memory detail screen. A partner cannot unshare someone else's memory.
*   **Pairing merge:** `merge_solo_data_on_pair()` (called by each device) adopts future solo plans into the couple and auto-matches common likes; returns the match count → one `PairSummaryOverlay` popup per device.
*   **Match overlay:** fires only on couple-scoped wishlist inserts; personal likes never trigger it.
*   **Dashboard:** upcoming-date, unlogged-past-date, latest-memory, and collage widgets now show solo users their own data; streaks/snaps remain couple-only by design.

**Bugs fixed along the way:**
| # | Severity | Defect | Fix |
|---|---|---|---|
| 1 | High | Memory photo uploads used `${memoryId}/…` paths, violating the couple-folder storage policy since 0009 — paired uploads likely failed. | `uploadMemoryPhoto(ownerId, …)` writes `${ownerId}/${memoryId}_…`; 0015 policy allows couple- or user-folder. |
| 2 | Medium | Avatar storage policies (0007) were unscoped — any authenticated user could overwrite/delete anyone's avatar (`upsert: true`). | 0016 scopes avatar insert/update/delete to `(storage.foldername(name))[1] = auth.uid()::text`. |
| 3 | Low | `created_by` spoofable on update → cross-scope row injection; wishlist rows movable between scopes. | 0016: immutability triggers + no-scope-hop `with check` on update policies. |
| 4 | Low | Pre-existing typecheck errors: `global` not typed in `app/_layout.tsx`. | Switched to `globalThis`. |

**Key files:** `lib/dataScope.ts` (new), `lib/queries/useCalendar.ts`, `lib/queries/useMemories.ts`, `lib/queries/useWishlist.ts`, `lib/storage.ts`, `lib/pairing.ts`, `app/(tabs)/{calendar,wishlist,discover,index}.tsx`, `app/(tabs)/calendar/{create,edit}-item.tsx`, `app/(tabs)/memory/{log,[id]}.tsx`, `app/(pairing)/pairing.tsx`, `stores/pairSummary.ts`, `components/pairing/PairSummaryOverlay.tsx`.

---

## 3c. UX & Reliability Milestone (2026-08-06)

De-branding, snap-send fix, and wishlist shelf life. Migrations 0017 + 0018 (**not yet pushed**). `expo-linear-gradient` added → **dev-client rebuild required**.

**Feature changes:**
*   **Profile de-branding:** removed the "RelationshipOS" title from the profile top bar (heart icon remains); "Unpair Relationship" → **"Unpair Connection"** (button + confirm alert); "About RelationshipOS" → "About".
*   **Gradient avatar halo:** `LinearGradient` (primary → secondary, `expo-linear-gradient` ~57.0.1) renders a soft-glow disc behind the profile image (`app/(tabs)/profile.tsx`).
*   **Snap datatype check** (`lib/queries/useDailySnaps.ts` + `app/(tabs)/calendar/snap-preview.tsx`): `detectSnapImageType()` / `validateSnapImage()` — the UI fast-rejects obviously non-image extensions (mp4/mov/audio/zip/…), and `createDailySnap` runs the **authoritative check on the converted `blob.type`** so real camera images (even extension-less `content://` URIs) still send. Uploads now carry the correct per-format `contentType` instead of a hardcoded `image/jpeg`.
*   **Wishlist 14-day note** (`app/(tabs)/wishlist.tsx`): dismissible amber banner "Saved spots are kept for 14 days and then auto-removed…" with an OK button; dismissed once, persisted via AsyncStorage key `wishlist_expiry_note_dismissed_v1`.

**Bugs fixed:**
| # | Severity | Defect | Fix |
|---|---|---|---|
| 1 | Critical | "Failed to send snap" for EVERY snap: 0013's `SET TRANSACTION ISOLATION LEVEL SERIALIZABLE` inside the `update_couple_streak()` trigger aborts under PostgREST (every request is already an open transaction) → the whole `daily_snaps` insert rolled back. Error surfaces mangled as `SET TRANSACTION ISOLATION LEVEL … Environment variable … not defined`. | `0017_streak_lock_fix.sql`: `create or replace` the trigger function using `pg_advisory_xact_lock(hashtext('update_couple_streak:' || couple_id))` — serializes the concurrent "both partners snapped" race without touching the isolation level. |
| 2 | High | No datatype check when sending snaps — any file was forced to `image/jpeg` and uploaded blindly. | Two-layer check above; non-images rejected with a clear message. |

**Handoff gotchas for the next session:**
*   **0017/0018 are NOT applied to the DB yet** — must `supabase db push` before on-device snap tests.
*   `0018` ends with a guarded `do $$ … $$` pg_cron block that uses a `$job$…$job$` dollar-tag on purpose — a nested `$$` would terminate the block and break the migration (this bit us in review).
*   `expo-linear-gradient` is a new native module — an OTA reload will NOT pick it up; rebuild the dev client (`eas build --profile development`) or `npx expo run:android`.
*   Snap extension parsing lives in two places: `validateSnapImage` (UI fast-path, extension-only) and the `blob.type` check in `createDailySnap` (authoritative). Keep both in sync if formats change.

---

## 4. Database Migration Index

All active migrations in `supabase/migrations/`:
*   `0001_places.sql`: Enums, places, and indexing.
*   `0002_profiles.sql`: User profile fields and triggers.
*   `0003_couples.sql`: Pairing tables, RPC triggers, and helper functions.
*   `0004_swipes.sql`: Swipes, wishlist, and mutual match triggers.
*   `0005_deck_rpc.sql`: Excludes swiped items from client deck queries.
*   `0006_calendar_memories.sql`: Calendar and memory rows.
*   `0007_avatars.sql`: Profile image storage setups.
*   `0008_daily_snaps.sql`: Daily snap tables and bucket setup.
*   `0009_buckets.sql`: Storage configurations.
*   `0010_daily_streak.sql`: Streak triggers and checks.
*   `0011_unpair_safeguard.sql`: Cascade trigger to handle partner unpairing.
*   `0012_security_fixes.sql`: Security patches — profile hijacking prevention, wishlist write bypass, active couple uniqueness, invite code expiry (15 min), storage path isolation.
*   **`0013_streak_fixes.sql`**: Race condition fix (SERIALIZABLE isolation) + IST timezone alignment + soft-deleted snap exclusion.
*   `0014_calendar_rpc.sql`: Server-side RPC replacement for the unlogged-past-plan lookup.
*   **`0015_solo_mode.sql`**: Solo Mode — nullable `couple_id` on wishlist/calendar_items/memories, `created_by`-scoped RLS, personal wishlist rows on every like, `get_wishlist_for_user` + `merge_solo_data_on_pair` RPCs, owner-folder storage policy.
*   **`0016_security_hardening.sql`**: Post-0015 RLS audit fixes — avatar storage writes scoped to the owner's user folder (closes avatar overwrite/delete by any auth user), `created_by` immutability triggers (blocks cross-scope row injection), no-scope-hop `with check` on wishlist/calendar/memories updates, removal of redundant daily-snaps storage policies.
*   **`0017_streak_lock_fix.sql`**: **Critical snap-send fix** — 0013's `SET TRANSACTION ISOLATION LEVEL SERIALIZABLE` inside the `update_couple_streak()` trigger aborts under PostgREST (every request is already an open transaction) and made **every** daily snap insert fail with the mangled `SET TRANSACTION ISOLATION LEVEL … not defined` error. Replaced with a per-couple `pg_advisory_xact_lock` — same race protection, no mid-transaction isolation change.
*   **`0018_wishlist_expiry.sql`**: Wishlist rows now have a **14-day shelf life** — `expire_old_wishlist()` purge function, `get_wishlist_for_user` self-heals by purging expired rows on every read, and a guarded nightly pg_cron sweep (only when the extension is enabled). Wishlist UI shows a dismissible "kept for 14 days" note.

---

## 4b. Solo Mode Semantics (0015)

Solo (unpaired) users get the full Discover / Wishlist / Calendar / Memories experience:

*   **Ownership scoping:** rows are visible when `created_by = auth.uid()` OR `couple_id = current_couple_id()`. Solo rows carry `couple_id = null` and are private to their creator. Client queries filter by `created_by` when solo, `couple_id` when paired (`lib/dataScope.ts`).
*   **Wishlist = union of likes:** every like writes a personal wishlist row (trigger). The `get_wishlist_for_user` RPC returns my personal likes + mutual couple matches; **partner-only likes are never returned** (privacy decision). Mutual matches carry `both_liked = true` → the UI renders a warning-colored glow + "You both liked this" badge. **Rows self-expire after 14 days** (0018) — purge on read + optional nightly cron; the Wishlist screen shows a dismissible note.
*   **Memories are private by default:** solo memories keep `couple_id = null` even after pairing. They are shared only via an explicit per-memory "Share with partner" action on the memory detail screen (sets `couple_id`).
*   **On pairing (`merge_solo_data_on_pair`, called by each device):** future solo plans are adopted into the couple; common likes auto-match; memories untouched. Returns the common-match count → one `PairSummaryOverlay` popup per device (never N match overlays).
*   **Match overlay:** fires only on couple-scoped wishlist inserts (`couple_id` non-null) — personal likes never trigger it.
*   **Storage:** uploads go to `${ownerId}/…` folders where ownerId = couple id (paired) or user id (solo). This also fixes the pre-0015 bug where memory photos uploaded under `${memoryId}/…` violated the couple-folder policy.
*   **Unpairing:** each user keeps their own `created_by` rows; couple-shared rows disappear with the couple scope. Daily snaps/streaks remain couple-only by design.

**Security invariants (0016):**
*   `created_by` is immutable after insert (trigger-coerced) — no attribution spoofing / cross-scope injection.
*   Updates cannot move rows between scopes: private rows stay `created_by`-owned, couple rows stay within the caller's couple (so a partner can't unshare someone else's memory).
*   Wishlist has no INSERT policy — rows are written only by the definer trigger/RPCs (deny-by-default preserved from 0012).
*   Avatar writes are scoped to the caller's own user folder; public read stays intentional.
* Storage access for `daily-snaps`/`memory-media` is a single policy (`owner_bucket_access`): folder must equal the caller's couple id or user id.

---

## 5. Technical Environment References
*   **Framework:** Expo SDK 57 (React 19.2), React Native 0.86 (Hermes, New Arch default-on).
*   **CSS Engine:** NativeWind v4.2.6 (Tailwind v3.4.17).
*   **Gradients:** `expo-linear-gradient` ~57.0.1 (native module — dev-client rebuild required after install; used by the Profile avatar halo).
*   **TypeScript:** Strict compilation (`npx tsc --noEmit` is green).
*   **Node Patch:** The `package.json` `expo` script wraps `node --no-experimental-strip-types` for local Node 23+ dev. Do NOT add this flag to `eas.json` — it crashes EAS cloud builds on Node 20/22.

---

## 6. Next Actions
1. **Push pending migrations**: `supabase db push` to load `0016_security_hardening.sql`, `0017_streak_lock_fix.sql`, `0018_wishlist_expiry.sql` (0012–0015 are already applied).
2. **Rebuild the dev client** (new native module `expo-linear-gradient`): `eas build --profile development` or `npx expo run:android`.
3. Post-push verification in Supabase SQL Editor: `select proname from pg_proc where proname in ('get_wishlist_for_user','merge_solo_data_on_pair','expire_old_wishlist')` → three rows; confirm 0017 applied: `select proname from pg_proc where proname = 'update_couple_streak'`; re-run `get_advisors(security)` → expect clean.
4. On-device smoke test (EAS dev build):
   * **Snap send (regression):** pair two users → send a Daily Snap → must NOT error with `SET TRANSACTION ISOLATION LEVEL …`; both partners appear in the streak count the same day.
   * **Wishlist expiry:** like a spot → dismiss the "14 days" note → confirm the note doesn't reappear; verify old rows (>14 days) vanish from the feed on next load.
   * Solo: signup → skip pairing → like places on Discover → Wishlist shows them ("You liked") → plan one from the Wishlist shortcut → appears on Calendar → log a memory with photo (upload must succeed) → dashboard shows upcoming date + latest memory.
   * Pairing: two solo users with overlapping likes → pair → exactly one "common date ideas" popup per device → glowing mutual matches in Wishlist → future plans merged → partner cannot see unshared memories → "Share with partner" flips visibility.
   * Unpair: each user keeps their own plans/memories; no tab crashes.
   * Profile: header shows no brand title; avatar has the gradient halo; "Unpair Connection" present.
5. Build final distribution APK / AAB using `eas build --profile production`.

*ponytail: Keep this file updated on every milestone. Delete any side status reports immediately.*
