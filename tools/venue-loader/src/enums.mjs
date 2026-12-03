/**
 * tools/venue-loader/src/enums.mjs
 *
 * Postgres enum domains copied from supabase/migrations/0001_places.sql.
 * These are the *client-side* mirror: a dataset that passes validation here is
 * guaranteed to insert, and test/parity.test.mjs asserts this file still agrees
 * with the migration text (and with a live database when one is reachable).
 *
 * Order matters little, but the values must match byte-for-byte: Postgres enum
 * labels are case-sensitive, so 'Cafe' would fail at INSERT time deep inside a
 * transaction instead of at validation time.
 */

export const PLACE_CATEGORIES = Object.freeze([
  'restaurant',
  'cafe',
  'resort',
  'art_cafe',
  'pottery',
  'adventure',
  'movie',
  'workshop',
  'event',
  'live_music',
  'festival',
  'attraction',
  'experience',
  'other',
]);

export const MOOD_TAGS = Object.freeze([
  'romantic',
  'budget',
  'luxury',
  'adventure',
  'nature',
  'nightlife',
  'indoor',
  'outdoor',
  'trending',
  'chill',
  'foodie',
]);

export const PLACE_SOURCES = Object.freeze(['manual', 'google_places', 'import']);

/** Columns on public.places that carry an enum type, used by the live check. */
export const ENUM_COLUMNS = Object.freeze([
  { table: 'places', column: 'category', type: 'place_category', values: PLACE_CATEGORIES },
  { table: 'places', column: 'moods', type: 'mood_tag', values: MOOD_TAGS, array: true },
  { table: 'places', column: 'source', type: 'place_source', values: PLACE_SOURCES },
]);

/**
 * The exact partial-unique-index predicate from 0023
 * (`places_external_ref_key on public.places (external_ref) where external_ref is not null`).
 * ON CONFLICT must repeat it, otherwise Postgres rejects the arbiter with
 * SQLSTATE 42P10 ("there is no unique constraint matching given keys").
 */
export const EXTERNAL_REF_CONFLICT_TARGET =
  'on conflict (external_ref) where external_ref is not null';

/** The literal regex + trim characters 0023 uses to build the slug. Keep in sync. */
export const SLUG_SQL = Object.freeze({
  nonAlnumRegex: '[^a-zA-Z0-9]+',
  replacement: '-',
  trimChars: '-',
});
