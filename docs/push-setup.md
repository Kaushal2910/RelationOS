# Push notifications — setup & operations runbook

RelationOS delivers "your partner did something" pushes through Expo. The chain is:

```
INSERT (daily_snaps | wishlist match | calendar_items)
  → AFTER INSERT trigger  (migration 0026)
  → net.http_post  (pg_net, header X-Internal-Secret from Vault)
  → Edge Function supabase/functions/push-dispatch  (verify_jwt = false)
  → get_partner_push_tokens(couple_id, actor_user_id)   -- Postgres decides recipients
  → https://exp.host/--/api/v2/push/send  →  FCM (Android) / APNs (iOS)
```

Nothing is delivered until the three one-time setups below exist. Each step is done
once per environment (`development` / `preview`, and `production`).

| Credential                        | Where it lives                                  | Who uses it              |
| --------------------------------- | ----------------------------------------------- | ------------------------ |
| `google-services.json`            | EAS file env var per environment (never in git) | Android build (FCM)      |
| APNs `.p8` key + Key ID / Team ID | EAS Credentials (`eas credentials`)             | iOS build (APNs)         |
| `PUSH_WEBHOOK_SECRET`             | Supabase Vault **and** Edge Function secrets    | pg_net ↔ `push-dispatch` |
| `EDGE_FUNCTIONS_BASE_URL`         | Supabase Vault                                  | pg_net (target URL)      |

`*.p8` keys are already git-ignored (`.gitignore`), and `google-services.json` must
never be committed — keep the real file out of the repo and upload it as an EAS file
environment variable (step 1).

## 1. One-time: Android / FCM (`google-services.json`)

Firebase Cloud Messaging is the transport Android uses; Expo Push forwards to it.

1. Create (or reuse) a Firebase project at <https://console.firebase.google.com> and
   add an **Android app** with package name `com.relationos.app` (must match
   `app.config.ts` → `android.package`, otherwise FCM rejects the token).
2. Download `google-services.json` and put it at the repository root (it is picked up
   by `expo prebuild` / EAS Build). Do **not** commit it.
3. Upload it to EAS as a **file** environment variable, once per environment:

   ```bash
   eas env:create --environment production --name GOOGLE_SERVICES_JSON \
     --type file --value ./google-services.json --visibility secret
   eas env:create --environment preview    --name GOOGLE_SERVICES_JSON \
     --type file --value ./google-services.json --visibility secret
   eas env:create --environment development --name GOOGLE_SERVICES_JSON \
     --type file --value ./google-services.json --visibility secret
   ```

EAS Build materialises the file into the native project, so `android/` never has to
be committed. If the FCM project changes, bump `runtimeVersion` by rebuilding (the
fingerprint policy handles this) — OTA alone cannot re-register a new sender ID.

## 2. One-time: iOS / APNs (`.p8` key in EAS Credentials)

1. In the Apple Developer portal → **Keys** → create a key with **Apple Push
   Notifications service (APNs)** enabled. Download the `.p8` **once** (Apple only
   lets you download it a single time) and note the **Key ID** and your **Team ID**.
2. Upload it to EAS for both platforms' credentials:

   ```bash
   eas credentials --platform ios
   # → Build Credentials → production (or preview/development)
   # → Push Notifications: upload the .p8, paste Key ID + Team ID
   ```

   The `expo-notifications` plugin in `app.config.ts` already writes the
   `aps-environment` entitlement (`development` locally, `production` for
   `EAS_BUILD_PROFILE=production`). A build made with the development profile will
   only receive sandbox pushes — test with a `preview`/`production` build before
   store submission.

3. Rebuild after adding a key. Push credentials are baked into the provisioning
   profile, so an existing binary keeps working only if the key was already present.

## 3. One-time: Supabase secrets (Staging & Production)

Two independent stores must hold the **same** `PUSH_WEBHOOK_SECRET`:

**a) Postgres → Vault** (used by the trigger when it calls the function):

```sql
-- Run once per environment (SQL editor / `supabase db push` on a migration that is
-- never committed with a real value, or the dashboard editor).
select vault.create_secret('<random-32-byte-hex>', 'PUSH_WEBHOOK_SECRET',
                           'push-dispatch internal secret');
select vault.create_secret('https://<project-ref>.supabase.co', 'EDGE_FUNCTIONS_BASE_URL',
                           'base URL for pg_net callbacks');

-- Rotating an existing secret (create_secret fails if the name exists):
select vault.update_secret(
  (select id from vault.secrets where name = 'PUSH_WEBHOOK_SECRET'),
  '<new-random-32-byte-hex>'
);
```

Generate the value with `openssl rand -hex 32` (or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).

**b) Edge Function env** (used to authenticate the caller):

```bash
supabase secrets set PUSH_WEBHOOK_SECRET=<same value> --project-ref <project-ref>
```

**c) Enable `pg_net`** on the project — without it the triggers no-op silently (by
design: a missing extension must never block a user's write):

```sql
create extension if not exists pg_net;
```

Then deploy the function. `verify_jwt = false` is declared in `supabase/config.toml`
under `[functions.push-dispatch]`; the function authenticates with the header instead:

```bash
supabase functions deploy push-dispatch --project-ref <project-ref>
```

If any of these is missing the app keeps working — pushes just do not arrive, and
`enqueue_push_notification` raises a `warning` (`push_dispatch_failed …`) instead of
failing the insert. Check the Postgres logs first when nothing arrives.

## 4. Local development

The local stack works without any of the above: `supabase db reset` applies migration
0026 with no `pg_net` and empty Vault, and every trigger no-ops. To exercise the real
trigger path locally:

```bash
# 1. Serve the function with a throwaway secret, pointing at a mock/real Expo URL.
printf 'PUSH_WEBHOOK_SECRET=local-dev-secret\n' > supabase/functions/.env.local
supabase functions serve push-dispatch --env-file supabase/functions/.env.local

# 2. Give Postgres the same secret + a container-reachable base URL.
docker exec -i supabase_db_relationos psql -U postgres <<'SQL'
create extension if not exists pg_net;
select vault.create_secret('local-dev-secret', 'PUSH_WEBHOOK_SECRET');
select vault.create_secret('http://host.docker.internal:54321', 'EDGE_FUNCTIONS_BASE_URL');
SQL
```

`supabase db reset` wipes the Vault rows — re-run step 2 after every reset.

The automated suite owns this end-to-end (mock Expo endpoint, no network egress):

```bash
npm run db:start && npm run db:reset
node scripts/test-push-dispatch.mjs
```

It proves token ownership transfer, caller-scoped unregistration,
`get_partner_push_tokens` being service-role-only, the `401` secret guard, the generic
payloads, and `DeviceNotRegistered` pruning. `EXPO_PUSH_API_URL` (optional) overrides
the Expo endpoint — used by the test to point at its local mock server.

## 5. Client wiring (already shipped)

| File                   | Responsibility                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/notifications.ts` | Permission + channel setup, `registerForPushNotificationsAsync()`, `unregisterPushNotificationsAsync()`, `getNotificationRoute()` allowlist |
| `app/_layout.tsx`      | Registers the token once a session exists; navigates on tap (listener + cold start)                                                         |
| `lib/auth.ts`          | Calls `unregisterPushNotificationsAsync()` **before** `signOut()` (best-effort)                                                             |

Behaviour worth knowing:

- Simulators/emulators short-circuit (`Device.isDevice === false`) — no crash, no token.
- Permission denial is a normal outcome; the app keeps working and never re-prompts.
- Signing in as a different account **on the same device** transfers the token to the
  new user (`register_push_token` upserts by token value), so the previous account
  stops receiving that device's pushes.
- Deleting an account cascades `push_tokens` away with `auth.users`; no explicit
  cleanup is needed in `delete-account`.

## 6. Payload privacy invariants

Lockscreen copy is fixed per event and deliberately generic — never a venue name, a
snap caption or a calendar note:

| Event           | Title          | Body                                       | Route              |
| --------------- | -------------- | ------------------------------------------ | ------------------ |
| `daily_snap`    | New Daily Snap | Your partner sent you a snap               | `/(tabs)`          |
| `match`         | It's a Match!  | You both liked a new date spot             | `/(tabs)/wishlist` |
| `calendar_plan` | New Date Plan  | Your partner added a plan to your calendar | `/(tabs)/calendar` |

Recipients always come from Postgres (`get_partner_push_tokens`), never from the
request body, and the client only navigates to routes in `NOTIFICATION_ROUTES`. Any new
event must be added in **both** places (`push-dispatch/index.ts` and
`lib/notifications.ts`).

## 7. Ops

- **Dead tokens**: a ticket with `DeviceNotRegistered` sets `is_active = false` on the
  row. It is re-armed the next time that install registers (reinstall/upgrade), so no
  manual pruning is required.
- **Rotation**: rotate `PUSH_WEBHOOK_SECRET` in both stores (Vault + function secrets)
  in the same change; the function returns `500 missing_push_webhook_secret` rather
  than accepting everything if its own env is empty.
- **Failure visibility**: `pg_net` requests are fire-and-forget. `net._http_response`
  keeps the last responses for debugging:

  ```sql
  select id, status_code, content, created_at
    from net._http_response order by created_at desc limit 20;
  ```

- **`verify_jwt = false` is intentional**: `pg_net` has no session to attach. The
  function never trusts the body's identity for recipients — it only passes
  `couple_id` / `actor_user_id` to a definer function that re-checks the couple is
  `active`.
