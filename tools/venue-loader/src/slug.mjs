/**
 * tools/venue-loader/src/slug.mjs
 *
 * One source of truth for `places.external_ref` and for S3 object keys.
 *
 * supabase/migrations/0023_core_loop_hardening_and_retention.sql backfills the
 * column with:
 *
 * nullif(btrim(lower(regexp_replace(coalesce(city,'') || '-' || coalesce(name,''),
 * '[^a-zA-Z0-9]+', '-', 'g')), '-'), '')
 *
 * The loader has to produce the identical string, or a re-run inserts a second
 * row instead of updating the first one. test/sql-parity.test.mjs diffs this
 * function against Postgres itself.
 */

/** `[^a-zA-Z0-9]+` → single '-', exactly like regexp_replace(..., 'g'). */
const NON_ALNUM = /[^a-zA-Z0-9]+/g;
const LEADING_TRAILING_DASH = /^-+|-+$/g;

/**
 * @param {string | null | undefined} city
 * @param {string | null | undefined} name
 * @returns {string | null} the 0023 slug, or null when nothing survives (the SQL yields NULL)
 */
export function externalRefFor(city, name) {
  const joined = `${city ?? ''}-${name ?? ''}`;
  const collapsed = joined.replace(NON_ALNUM, '-');
  const slug = collapsed.toLowerCase().replace(LEADING_TRAILING_DASH, '');
  return slug === '' ? null : slug;
}

/** Folder-safe key segment: `Pune` → `pune`, `Navi Mumbai` → `navi-mumbai`. */
export function cityKeyFor(city) {
  const key = `${city ?? ''}`
    .replace(NON_ALNUM, '-')
    .toLowerCase()
    .replace(LEADING_TRAILING_DASH, '');
  if (key === '') {
    throw new Error(`city key would be empty for city ${JSON.stringify(city)}`);
  }
  return key;
}

/** A venue folder name must be a single, boring path segment. */
export const VENUE_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/** `<workflow input>` → `places/<city>/<slug>/<file>`; the only place keys are built. */
export function objectKey(cityKey, venueSlug, file) {
  return `places/${cityKey}/${venueSlug}/${file}`;
}

/** Object keys are stored verbatim in cover_url / place_images.url. */
export const OBJECT_KEY_PATTERN =
  /^places\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*\/[a-z0-9_.-]+$/;
