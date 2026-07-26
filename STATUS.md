# RelationOS — Master Project Status

Master status sheet tracking P0 to P6 deliverables, database schema states, toolchain details, and runtime environments.

---

## 1. Executive Summary
RelationOS (V1 Core Loop) is **code-complete, typecheck-green, and verified on-device** (via EAS Dev Builds). 
The core matching, swipe discovery deck, layout scaling, safe-area adjustments, memory image uploads, and security migrations are implemented.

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

---

## 5. Technical Environment References
*   **Framework:** Expo SDK 57 (React 19.2), React Native 0.86 (Hermes, New Arch default-on).
*   **CSS Engine:** NativeWind v4.2.6 (Tailwind v3.4.17).
*   **TypeScript:** Strict compilation (`npx tsc --noEmit` is green).
*   **Node Patch:** The `package.json` `expo` script wraps `node --no-experimental-strip-types` for local Node 23+ dev. Do NOT add this flag to `eas.json` — it crashes EAS cloud builds on Node 20/22.

---

## 6. Next Actions
1. Run `supabase db push` to load `0012_security_fixes.sql` and `0013_streak_fixes.sql` into your database environment.
2. After push, verify streak trigger exists: in Supabase SQL Editor run `select proname from pg_proc where proname = 'update_couple_streak'` — should return one row.
3. Build final distribution APK / AAB using `eas build --profile production`.
4. On-device smoke test: edit a calendar item from a past month → verify it loads correctly (not "Plan Not Found").

*ponytail: Keep this file updated on every milestone. Delete any side status reports immediately.*
