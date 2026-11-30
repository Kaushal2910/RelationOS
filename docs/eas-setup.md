# EAS build & OTA runbook

RelationOS ships native binaries through **EAS Build** and JS/asset-only fixes through
**EAS Update**. This file covers the one-time setup and the rules that keep OTA safe.

## What is configured where

| Setting                   | File                                           | Value                                                                         |
| ------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------- |
| EAS project id            | `app.config.ts` (`extra.eas.projectId`)        | `7995ab73-741d-4f1b-9c6d-2490057755d2`                                        |
| OTA endpoint              | `app.config.ts` (`updates.url`)                | `https://u.expo.dev/7995ab73-741d-4f1b-9c6d-2490057755d2`                     |
| Runtime versioning        | `app.config.ts` (`runtimeVersion`)             | `{ policy: 'fingerprint' }`                                                   |
| Build profiles / channels | `eas.json`                                     | `development`, `preview`, `production`                                        |
| Env vars                  | **EAS Environment Variables** (not `eas.json`) | `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_KEY`, `EXPO_PUBLIC_CDN_URL` |
| OTA publishing            | `.github/workflows/ota-update.yml`             | manual `workflow_dispatch` only                                               |

Each build profile sets `environment` and `channel` to the same name, so `eas build` and
`eas update --environment <name>` read one source of truth. The `EXPO_PUBLIC_*` values are
public by design (they are embedded in the client bundle; RLS is the security boundary) —
server secrets must never be added here.

## 1. One-time: EAS environment variables

Run these from the repo root, once per environment, after `eas login`. Replace the
placeholders with that environment's own Supabase project values — never reuse the
production project for `development` or `preview`.

```bash
# development
eas env:create --environment development --name EXPO_PUBLIC_SUPABASE_URL   --value "https://<dev-project-ref>.supabase.co" --visibility plaintext
eas env:create --environment development --name EXPO_PUBLIC_SUPABASE_KEY   --value "sb_publishable_<dev-key>"           --visibility plaintext

# preview
eas env:create --environment preview     --name EXPO_PUBLIC_SUPABASE_URL   --value "https://<preview-project-ref>.supabase.co" --visibility plaintext
eas env:create --environment preview     --name EXPO_PUBLIC_SUPABASE_KEY   --value "sb_publishable_<preview-key>"       --visibility plaintext

# production
eas env:create --environment production  --name EXPO_PUBLIC_SUPABASE_URL   --value "https://<prod-project-ref>.supabase.co" --visibility plaintext
eas env:create --environment production  --name EXPO_PUBLIC_SUPABASE_KEY   --value "sb_publishable_<prod-key>"          --visibility plaintext
```

`EXPO_PUBLIC_CDN_URL` is **optional** — add it only once media is served through a CDN.
`lib/env.ts` requires an `http(s)` URL when it is present and ignores it when unset:

```bash
eas env:create --environment production --name EXPO_PUBLIC_CDN_URL --value "https://cdn.relationos.app" --visibility plaintext
```

Only publishable/anon keys belong here. `lib/env.ts` refuses anything that is not
`sb_publishable_*` or a legacy anon JWT, so a `service_role` key fails at app start
instead of shipping quietly.

## 2. One-time: Expo access token → GitHub secret

1. Create a robot/access token at <https://expo.dev/settings/access-tokens>, scoped to the
   account that owns the project (read + write on EAS).
2. Store it in GitHub as `EXPO_TOKEN`:
   - repository secret → used by `preview`, or
   - environment secret on `production` → preferred, so it is only readable inside an
     approved production run.

No Supabase key or URL is ever stored in the workflow: the OTA job only uses throwaway
`EXPO_PUBLIC_*` values to load `app.config.ts` locally, and the real ones come from EAS
at export time.

## 3. One-time: protect the `production` environment

The OTA job declares `environment: ${{ inputs.environment }}`, so GitHub Environment rules
apply before anything is published:

1. Settings → **Environments** → `production` → **Required reviewers** → add the release
   owner(s). Every production OTA then waits for a human approval.
2. Optional but recommended: restrict `production` deployment branches to `main`. The
   workflow also fails closed if `production` is dispatched from any other ref.
3. Add the same protection to `preview` if preview should not be self-serve.

## 4. Shipping

```bash
# Native binary (needed for any native module, permission, icon or config change)
eas build --profile preview --platform android
eas build --profile production --platform all

# JS/asset-only fix — through GitHub Actions only
gh workflow run ota-update.yml -f environment=preview -f message="fix: copy tweak"
```

The workflow runs typecheck, lint, format check and tests before it publishes.

## 5. Rules of engagement

- **Never run `eas update` against `production` from a laptop.** Production OTA goes
  through `.github/workflows/ota-update.yml` so the branch guard, the approval rule and
  the pre-flight checks always apply.
- **OTA ships JavaScript and assets only.** A new native module, a permission, an icon or
  a config plugin change needs a new binary.
- **`runtimeVersion` is fingerprinted**, so a changed native module set produces a new
  runtime version. Compatible builds keep receiving updates; older builds simply stop
  receiving them instead of crashing on a bundle they cannot run.
- **Update branch must match the binary's channel.** `eas.json` sets `channel` to the
  profile name, and the workflow publishes to a branch of the same name.
- **Test `preview` first**, then dispatch `production` from `main`.
- **Bump `version`** in `app.config.ts` for every store submission; `autoIncrement` on the
  `production` profile handles the build number.
