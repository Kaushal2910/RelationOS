# Venue loader runbook (Docker, multi-city)

`tools/venue-loader` turns a per-city JSON dataset into catalogue rows plus
WebP renditions. It writes objects to **any S3-compatible bucket** (RustFS or
SeaweedFS locally, Cloudflare R2 in staging/prod) and UPSERTs `places` keyed on
**`external_ref`** — the slug migration `0023` derives. It is a batch job, so it
runs with `docker compose run`, never as a service.

| Piece                   | Where                                      | Notes                                                              |
| ----------------------- | ------------------------------------------ | ------------------------------------------------------------------ |
| CLI                     | `tools/venue-loader/src/cli.mjs`           | `--city` / `--dataset`, `--target`, `--images-dir`, `--dry-run`    |
| Schema + enum validator | `tools/venue-loader/src/schema.mjs`        | runs before any upload or write                                    |
| `external_ref` formula  | `tools/venue-loader/src/slug.mjs`          | mirrors `0023`; verified against Postgres in the tests             |
| WebP pipeline           | `tools/venue-loader/src/images.mjs`        | 1080px q82 (`cover`/`gallery_N`) + 400px q78 (`thumb`), EXIF gone  |
| S3 layer                | `tools/venue-loader/src/storage.mjs`       | HeadBucket → CreateBucket (local only) → PutObject                 |
| Postgres layer          | `tools/venue-loader/src/db.mjs`            | UPSERT + `place_images` reconcile, one transaction per venue       |
| Datasets                | `tools/venue-loader/datasets/<city>.json`  | `pune.json` ships with 41 venues                                   |
| Local bucket            | `docker-compose.yml` → `s3` (RustFS)       | API `:9100`, console `127.0.0.1:9101`, volume `s3_data`            |
| Alternative bucket      | `docker-compose.yml` → `seaweed` (profile) | S3 on `:8333`                                                      |
| Loader image            | `tools/venue-loader/Dockerfile`            | `node:22-alpine`, deps from `tools/venue-loader/package-lock.json` |

The loader has its own dependency manifest (`tools/venue-loader/package.json`);
the repo root `package.json` is the Expo app and stays free of CLI deps.

## Port map

Nothing here collides with the local Supabase stack (54320–54327, 54322) or with
Expo (8081–8083). RustFS's console is bound to loopback on purpose.

| Service        | Host port        | Inside the `relationos` network |
| -------------- | ---------------- | ------------------------------- |
| RustFS S3 API  | `9100`           | `s3:9000`                       |
| RustFS console | `127.0.0.1:9101` | `s3:9001`                       |
| SeaweedFS S3   | `8333`           | `seaweed:8333`                  |
| SeaweedFS UI   | `127.0.0.1:9333` | `seaweed:9333`                  |

`minio/minio` and `minio/mc` are not used — both images were removed from Docker
Hub. RustFS (Apache 2.0) is the default; SeaweedFS is the fallback.

Host ports are overridable when something else already owns them:
`S3_API_PORT` (default `9100`), `S3_CONSOLE_PORT` (`9101`), `SEAWEED_S3_PORT`
(`8333`), `SEAWEED_MASTER_PORT` (`9333`). The `s3`, `seaweed` and `venue-loader`
services carry Compose profiles, so `npm run db:start` — a plain
`docker compose up -d --wait` — never starts them nor binds their ports; the
in-network name (`s3:9000`) is unaffected by the host port choice.

## 0. Prerequisites

```bash
docker --version       # 24+ / Docker Desktop, Compose v2
docker compose config  # validates docker-compose.yml
docker compose --profile tools build venue-loader  # → relationos-venue-loader:local
```

Start the bucket and confirm its healthcheck goes green:

```bash
docker compose up -d s3
docker inspect --format '{{.State.Health.Status}}' relationos-s3   # healthy
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:9100/minio/health/live  # 200
```

## 1. Validate a city without touching anything

`--dry-run` writes nothing: it validates the schema, the enum values, duplicate
`external_ref`s, and every image (magic bytes, ≥100px, real WebP output), then
prints the UPSERT statement it _would_ run.

```bash
docker compose --profile tools run --rm venue-loader \
  --city=pune --target=local --dry-run
```

Add the photography to also exercise the optimizer (158 renditions for Pune):

```bash
docker compose --profile tools run --rm venue-loader \
  --city=pune --target=local --dry-run --images-dir=/assets
```

`/assets` is `./data_feeding/assests`, bind-mounted read-only. On the host, use the
host path instead:

```bash
cd tools/venue-loader
node src/cli.mjs --city=pune --target=local --dry-run --images-dir=../../data_feeding/assests
```

Expected output:

```
DRY RUN · target=local · Pune (pune) · 41 venues
  validation      0 errors, 0 warnings
  images          158/158 renditions rendered
  output          12.38 MB of WebP, widest full 1080px / widest thumb 400px
  database        41 UPSERT statements planned, none executed
  conflict target on conflict (external_ref) where external_ref is not null
  untagged rows adopted by (city, name)
```

## 2. Upload to the local bucket (and the local database)

The loader creates the bucket when `--target=local` (HeadBucket → CreateBucket).
Credentials come from `docker-compose.yml` defaults, so a compose run needs none.

```bash
# images only — no database involved
docker compose --profile tools run --rm venue-loader \
  --city=pune --target=local --images-dir=/assets --skip-db

# images + Postgres. Point SUPABASE_DB_URL at the stack you are allowed to write to.
docker compose --profile tools run --rm \
  -e SUPABASE_DB_URL="postgresql://postgres:postgres@host.docker.internal:54322/postgres" \
  venue-loader --city=pune --target=local --images-dir=/assets
```

`SUPABASE_DB_URL` is the direct Postgres URL (Supabase → Project Settings →
Database → Connection string). `host.docker.internal` resolves to your machine via
`extra_hosts`, so the container can reach the stack published on the host.

Check the result:

```bash
docker exec relationos-s3 sh -c 'ls /data/relationos-places/places/pune | head'
# or from a bucket-aware client:
aws --endpoint-url http://127.0.0.1:9100 s3 ls --recursive s3://relationos-places | head
```

Stored values are **relative object keys**, never URLs:

```
places/pune/vohuman_cafe/cover.webp     → places.cover_url
places/pune/vohuman_cafe/thumb.webp     → (card thumbnail)
places/pune/vohuman_cafe/gallery_1.webp → place_images.url (position 1)
places/pune/vohuman_cafe/gallery_2.webp → place_images.url (position 2)
```

The app turns them into URLs with `EXPO_PUBLIC_CDN_URL`. For the local bucket that
means a public URL such as `http://127.0.0.1:9100/relationos-places`; with R2 it is
the bucket's public / custom-domain base.

## 3. Add a new city

One file: `tools/venue-loader/datasets/<city-slug>.json`. No code, no registry.

```bash
cp tools/venue-loader/datasets/pune.json tools/venue-loader/datasets/bengaluru.json
$EDITOR tools/venue-loader/datasets/bengaluru.json   # set city + venues, keep the key shape
docker compose --profile tools run --rm venue-loader   --city=bengaluru --target=local --dry-run
```

A dataset file is
`{ schemaVersion: 1, city, cityKey?, source?, defaults?: { source, isActive, area }, venues[] }`.
`cityKey` is derived from `city`, so leave it out unless the derived key is wrong
(`Pune` → `pune`). `defaults` fills `source` / `isActive` / `area` for venues that
omit them. A venue
(`externalRef` omitted on purpose — the loader derives it, and the validator rejects
a hand-written value that disagrees with the 0023 formula):

```json
{
  "name": "Better Staff House",
  "slug": "better_staff_house",
  "category": "cafe",
  "description": "Colonial-era garden cafe on Doghouse Road, packed on weekends.",
  "area": "Chickpet",
  "priceLevel": 1,
  "avgCostInr": 300,
  "rating": 4.5,
  "moods": ["chill", "budget", "foodie"],
  "tags": ["heritage", "filter-coffee"],
  "images": {
    "dir": "better_staff_house",
    "cover": "cover.jpg",
    "gallery": ["gallery_1.jpg"]
  }
}
```

`images.dir` is the folder under `--images-dir`; leave it out to reuse `slug`.
Object keys are always `places/<cityKey>/<slug>/<rendition>.webp` with
`cover.webp`, `gallery_N.webp` (positional, N starts at 1) and `thumb.webp`, so the
source file names never reach the database.

Dataset rules (enforced by `schema.mjs`, which reports every problem at once before
anything is uploaded):

- Required per venue: `name`, `slug`, `category`, and a non-empty `moods[]`.
- `category` must be a `place_category` label, every `moods[]` entry a `mood_tag`
  label, `source` a `place_source` label (mirrored in `src/enums.mjs`).
- `slug` matches `^[a-z0-9][a-z0-9_-]{0,62}$`; `quiet/..` style values are rejected.
- `priceLevel` is 1–4, `rating` is 0–5, `lat`/`lng` come in pairs.
- Image entries are bare filenames ending in `.jpg`, `.jpeg`, `.png` or `.webp` —
  paths (`../x.jpg`, `/etc/x.jpg`) and outside the dataset root are invalid, and the
  pipeline re-checks containment before it opens a file.
- Unknown keys are errors, deliberately: a misspelled `price_Level` would otherwise
  be dropped silently and ship a half-empty card. Add the field to both `schema.mjs`
  and `db.mjs` when you genuinely need one.
- `images: { optional: true }` marks a venue whose photography is not harvested yet:
  the row upserts, no objects are written, and an existing
  `cover_url` / gallery is left untouched (`Fort JadhavGADH` is that case today).

### Where the Pune file came from

It is the 41 venues from the retired `data_feeding/generate_pune_seed.py` (which
includes the 41st, `Fort JadhavGADH`, absent from
`supabase/seed/seed_all_places.sql`), with:

- five venues' `moods` sanitised onto the enum
  (`Cafe Goodluck`, `Daily All Day`, `Marz-O-Rin`, `Kala Kollective`,
  `Fort JadhavGADH` — e.g. `heritage` and `aesthetic` are not `mood_tag` values);
- two images dropped: `prems/gallery_1.jpg` and `tales_spirits/gallery_1.jpg` are
  `<!DOCTYPE html>` pages from the old scraper, so 158 objects instead of 160;
- a `curation` note per touched venue, so the file records its own history.

`data_feeding/` now only holds `assests/` (the source photography above); its
seed scripts were retired in favour of this dataset — see `data_feeding/README.md`.

## 4. Seeded catalogues and `--adopt-untagged`

`supabase/seed/seed_all_places.sql` created its rows before `0023` introduced
`external_ref`, so those rows carry `external_ref is null`. They are **invisible to
`on conflict (external_ref)`**, and a plain UPSERT would mint one duplicate venue per
seeded row.

So before writing, the loader probes for an untagged row matching `(city, name)`
(`lower(btrim())` on both sides, the same normalisation used for the slug):

| Rows found | What the loader does                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------- |
| 0          | normal UPSERT: insert, or update the row that already carries the ref                              |
| exactly 1  | **adopt**: update that row by `id`, stamp the derived `external_ref`, reconcile its `place_images` |
| 2 or more  | keep the plain UPSERT and print ` ! <external_ref>: N rows already match …` — it never guesses     |

Adoption writes exactly the same columns as the UPSERT (`tests/schema.test.mjs` diffs the
two SET lists), and `where id = $20 and external_ref is null` means the statement can
only ever claim a row the conflict target was blind to. Nothing is deleted, so the
adopted `places.id` stays valid for wishlists.

```bash
# opt out and get a pure UPSERT-on-external-ref instead
docker compose --profile tools run --rm venue-loader \
  --city=pune --target=local --images-dir=/assets --adopt-untagged=off
```

On a catalogue that was already loaded once, the counts settle at
`0 inserted / 41 updated`, which is the idempotency proof §2 asks for.

## 5. Target safety

`--target` has **no default**, and the guard runs before any file or socket is used.

| `--target` | `R2_ENDPOINT` / `SUPABASE_DB_URL` requirement                                | Extra gate                    |
| ---------- | ---------------------------------------------------------------------------- | ----------------------------- |
| `local`    | loopback, `*.localhost`, `host.docker.internal`, or a dotless container name | —                             |
| `staging`  | a real host (private ranges refused)                                         | —                             |
| `prod`     | a real host over **https**                                                   | `--confirm-prod` is mandatory |

```bash
# refused: no target
docker compose --profile tools run --rm venue-loader --city=pune --dry-run
# refused: prod without the confirmation flag
docker compose --profile tools run --rm venue-loader --city=pune --target=prod
# refused: prod pointed at localhost
R2_ENDPOINT=http://127.0.0.1:9100 \
  docker compose --profile tools run --rm venue-loader --city=pune --target=prod --confirm-prod --dry-run
# refused: --target=local pointed at R2 (use staging/prod for that)
R2_ENDPOINT=https://<account>.r2.cloudflarestorage.com \
  docker compose --profile tools run --rm venue-loader --city=pune --target=local --dry-run
```

Exit codes: `0` success, `1` a guard or validation refused the run, `2` upload or
database failure. The loader never `DELETE`s a `places` row; wishlists point at
`places.id`, so re-running must update, not replace.

## 6. Staging / production R2

Export the write credentials in the shell that runs Docker (never in the repo — see
`.gitleaks.toml`, which CI enforces):

```bash
export R2_ENDPOINT="https://<account-id>.r2.cloudflarestorage.com"
export R2_BUCKET="relationos-places"
export R2_ACCESS_KEY_ID="<r2 api token access key id>"
export R2_SECRET_ACCESS_KEY="<r2 api token secret access key>"

# 1. proofread against the real dataset, zero writes
docker compose --profile tools run --rm venue-loader --city=pune --target=staging --dry-run
docker compose --profile tools run --rm venue-loader \
  --city=pune --target=staging --images-dir=/assets

# 2. same URL rules, prod adds the confirmation
docker compose --profile tools run --rm venue-loader \
  --city=pune --target=prod --confirm-prod --images-dir=/assets
```

Notes for a hosted run:

- The loader does **not** create buckets outside `--target=local`. Create the R2
  bucket first, or the run fails with `bucket_missing`.
- Set the bucket so the app can read the keys: either a public bucket/custom
  domain (`EXPO_PUBLIC_CDN_URL`) or a signed-URL layer.
- `--target=prod --skip-db` is refused on purpose (images with no rows).

## 7. Tests

```bash
cd tools/venue-loader
npm ci
npm test              # everything, services-dependent suites skip when absent
```

| Suite                     | Needs                                    | Proves                                                                                                             |
| ------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `tests/schema.test.mjs`   | —                                        | Pune: 41 venues, 0 invalid enums, 0 duplicate refs, every rejection case the validator owns, migration drift guard |
| `tests/slug.test.mjs`     | `startPostgres()` auto on Docker, or env | the `0023` slug formula, table-driven and against real Postgres                                                    |
| `tests/config.test.mjs`   | —                                        | every `--target` guard above (missing/unknown target, prod confirmation, localhost↔remote)                         |
| `tests/images.test.mjs`   | —                                        | 1080/400 WebP, EXIF+GPS stripped, corrupt/tiny/disguised rejected                                                  |
| `tests/loader.test.mjs`   | —                                        | dry-run writes nothing, validation precedes uploads                                                                |
| `tests/s3.test.mjs`       | `VENUE_LOADER_TEST_S3=1`                 | bucket create, upload, 200 read-back (158 objects for Pune)                                                        |
| `tests/postgres.test.mjs` | `VENUE_LOADER_TEST_PG_URL`               | idempotent UPSERT, no `places` deletion, SQLSTATE 42P10 without the predicate                                      |

Run the service suites against the local stack:

```bash
docker compose up -d s3

# a THROWAWAY database — never the shared local Supabase stack
docker run -d --name relationos-loader-test-pg -p 55432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=loader_test postgres:17-alpine

cd tools/venue-loader
VENUE_LOADER_TEST_S3=1 \
VENUE_LOADER_TEST_IMAGES=../../data_feeding/assests \
VENUE_LOADER_TEST_PG_URL=postgresql://postgres:postgres@127.0.0.1:55432/loader_test \
  npm test
```

`postgres.test.mjs` applies `supabase/migrations/0001_places.sql` plus the `E5`
block of `0023` into that database, so the test exercises the real partial unique
index instead of a hand-rolled stand-in.

## 8. Troubleshooting

| Symptom                                   | Cause / fix                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `ECONNREFUSED 127.0.0.1:9100`             | bucket not up: `docker compose up -d s3` (SeaweedFS users set `R2_ENDPOINT=http://127.0.0.1:8333`)     |
| `local_target_remote_url`                 | a hosted endpoint with `--target=local`; use `--target=staging`/`prod`                                 |
| `SQLSTATE 42P10`                          | migration `0023` not applied, so the partial index is missing                                          |
| `bucket_missing` on staging/prod          | create the R2 bucket; the loader only auto-creates for `--target=local`                                |
| `signature does not match` / 403 from SDK | wrong `R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`, or `R2_FORCE_PATH_STYLE=false` against RustFS         |
| a city that looks identical did not merge | the two rows carry different `external_ref`s; check `select external_ref from places where city = '…'` |
| a container cannot reach a host port      | use `host.docker.internal` (mapped via `extra_hosts`), or `--network host` on Linux                    |

## 9. Flags and environment

`node src/cli.mjs --help` prints the same contract.

| Flag                              | Default            | Effect                                                                                 |
| --------------------------------- | ------------------ | -------------------------------------------------------------------------------------- |
| `--city=<slug>`                   | —                  | loads `tools/venue-loader/datasets/<slug>.json`; `cityKey` comes from the slug         |
| `--dataset=<path>`                | —                  | explicit dataset file, for a city you have not committed yet                           |
| `--target=<local\|staging\|prod>` | **none, required** | selects the URL safety rules (see §5)                                                  |
| `--adopt-untagged=<unique\|off>`  | `unique`           | see §4: stamp the ref on a single untagged (city, name) row instead of duplicating it  |
| `--images-dir=<path>`             | —                  | source photography; without it the run is rows-only (`imagesSkipped: "not_requested"`) |
| `--dry-run`                       | off                | validate + render WebP in memory, write nothing anywhere                               |
| `--skip-images`                   | off                | no image work and no uploads; existing `place_images` rows are left alone              |
| `--skip-db`                       | off                | no database connection at all; objects still upload (never with `--target=prod`)       |
| `--confirm-prod`                  | off                | second gate for `--target=prod`                                                        |
| `--help`, `--version`             | —                  | contract / image version                                                               |

| Variable                                    | Default in `docker-compose.yml`                                      | Notes                                                                                    |
| ------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `R2_ENDPOINT`                               | `http://s3:9000`                                                     | RustFS inside the compose network; `http://127.0.0.1:9100` from the host                 |
| `R2_BUCKET`                                 | `relationos-places`                                                  | auto-created only when `--target=local`                                                  |
| `R2_REGION`                                 | `us-east-1`                                                          | R2 accepts any region                                                                    |
| `R2_FORCE_PATH_STYLE`                       | `true`                                                               | required for RustFS/SeaweedFS, harmless for R2                                           |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | `relationos` / `relationos-dev`                                      | dev-only placeholders baked into `docker-compose.yml`; override them for any real bucket |
| `SUPABASE_DB_URL` (or `DATABASE_URL`)       | `postgresql://postgres:postgres@host.docker.internal:54322/postgres` | direct Postgres, not the pooled `bossTableUrl`/`directUrl`                               |

`defaults.source` must be a `place_source` label (`manual`, `import`, `partner`,
`scraped`); a venue's own `source` wins over it. There are no other
write-time environment inputs: provenance columns such as `source_org` are left to
the database defaults and are not rewritten once a row exists.

## 10. What the loader refuses to do

- `--target` missing, unknown, or mismatched with the endpoint it points at (§5).
- A dataset row whose `category` or `mood` is not a Postgres enum label — the whole run
  stops before a byte is written, so a bad Pune file cannot half-load.
- An `externalRef` in the dataset that disagrees with `0023`: it would create a duplicate
  venue for one typo.
- A `places` row deletion. `--skip-images` does not clear existing gallery rows either.
- Writing to a bucket it did not create (`--target=local` only) or a prod database without
  `--confirm-prod`.
- A `slug`/`images.dir` pair that escapes `places/<cityKey>/<slug>/`.
