# RelationOS

A couples' discovery app: swipe through curated date spots, keep a shared calendar of
plans, log memories, send daily snaps, and build a streak — alone or paired.

- **Stack:** Expo SDK 57 · React Native 0.86 (Hermes, New Architecture) · TypeScript ·
  NativeWind/Tailwind · Supabase (Postgres, Auth, Storage, Realtime) · TanStack Query ·
  Zustand · `expo-router`
- **Backend:** Supabase project linked via `supabase/` CLI (migrations in
  `supabase/migrations/`)

> **⚠️ Expo Go is NOT supported (SDK 57, custom native modules).** You must run a
> **dev client** build. A fresh `eas build --profile development` (or
> `npx expo run:android` / `run:ios`) is **required after installing any new native
> module** — an OTA reload will silently fail.

## Recent native-module additions — REBUILD REQUIRED

The following were added after the last dev-client build, so the running dev build is
**stale** until you rebuild:

| Module                 | Why it matters                           |
| ---------------------- | ---------------------------------------- |
| `expo-linear-gradient` | Profile avatar halo                      |
| `expo-secure-store`    | Auth session storage (Keychain/Keystore) |

```bash
eas build --profile development --platform android   # or ios
# or, with a device attached:
npx expo run:android
```

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Environment — copy the template and fill in real values
cp .env.example .env
#   EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_KEY — Supabase → Settings → API

# 3. Run on a dev client
npm start                 # press 'a' / 'i', or scan the QR with the dev client
                          # build from the step above (Expo Go is NOT supported).
```

## Scripts

| Command                           | What it does                                                                                                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm test`                        | Jest unit tests (`jest-expo` preset). Suites: `lib/auth`, `lib/pairing`, `lib/sessionStorage`, error reporting (logger → `error_logs`), RPC SQL contract tests, theme-contrast spot-check. |
| `npm run test:watch`              | Jest in watch mode                                                                                                                                                                         |
| `npx tsc --noEmit`                | Strict typecheck (must be green before PR)                                                                                                                                                 |
| `npm run android` / `npm run ios` | Native run against a connected device                                                                                                                                                      |
| `npm run web`                     | Web preview (Supabase works; SecureStore falls back)                                                                                                                                       |

### Notes on the test setup

- `tsconfig.json` sets `"types": ["jest", "node"]` so `@types/jest` globals resolve
  under Expo's tsconfig base.
- `jest` config lives in `package.json` (preset `jest-expo`, a permissive
  `transformIgnorePatterns` allowlist). RPC contract tests in
  `__tests__/rpc-contract.test.ts` assert that every RPC the client calls is defined,
  has IDOR/rate-limit guards, and has no `PUBLIC` execute grants — by parsing the
  migration SQL.

## Database migrations

```bash
npx supabase db push     # apply pending migrations to the linked project
npx supabase gen types typescript --linked > lib/database.types.ts   # regenerate types
```

Migrations 0016–0020 are applied; `0021_error_logging.sql` (remote error reporting) is
the pending one. Keep `lib/database.types.ts` in sync with the database — it is
generated, with alias exports appended for existing imports (see the header comment
in the file).

## Security

See [`SECURITY.md`](SECURITY.md) — auth rate limits (dashboard), RLS posture, RPC
lockdown, token storage, and how to verify.

## Error reporting

Crash/error visibility is **free and in-stack** (replaces the paid Sentry option):
`lib/logger.ts` `error()` ships the same redacted entry it prints to the
`error_logs` table (migration `0021`) via `lib/errorReporting.ts` — batched
(10s / 10 rows), fire-and-forget, never throws.

Read them in the Supabase Dashboard → SQL Editor:

```sql
select * from error_logs order by created_at desc limit 50;
```

Only `authenticated` users can INSERT (own rows, `user_id` forced server-side);
nobody reads through the client API. `0021` must be pushed before errors persist
(`npx supabase db push`).

## Layout

```
app/            expo-router routes (auth, onboarding, pairing, tabs, +not-found)
components/     UI + feature components (discovery deck, calendar, pairing)
lib/            supabase client, auth, session storage, queries, validation
stores/         zustand stores (session, discovery, pairSummary)
supabase/       migrations + seed
theme/          design tokens (mirror of global.css)
__tests__/      jest suites
```
