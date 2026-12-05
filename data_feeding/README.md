# data_feeding

Only `assests/` remains here (yes, the directory name is misspelled and is kept
because `docker-compose.yml` and the loader docs reference the path).

`assests/<venue-slug>/` holds the source photography the venue loader uploads to
S3. It is bind-mounted read-only into the `venue-loader` container at `/assets`,
and can be pointed at from the host:

```bash
node src/cli.mjs --city=pune --target=local --dry-run --images-dir=../../data_feeding/assests
```

## What was removed, and why it is safe

| Removed | Superseded by |
| --- | --- |
| `seed_5_places.sql`, `seed_10_places.sql`, `seed_places_<epoch>.sql` | `supabase/seed/seed_all_places.sql` (the merge of all five, run by `npm run db:reset`) |
| `generate_pune_seed.py` | `tools/venue-loader/datasets/pune.json` + the loader pipeline (upsert by `external_ref`, real image upload) |
| `scraped_places_registry.json` | The dataset's `venues[]` entries are the curated registry |
| `verify_supabase_urls.py` | The loader verifies uploads itself; `npm run test:db` covers place/media rows |

The old scripts wrote rows with hand-built SQL and placeholder URLs, so they
drifted from the schema. Nothing in `app/`, `supabase/` or `tools/` imports them.
