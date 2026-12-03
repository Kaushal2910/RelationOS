/**
 * tools/venue-loader/src/db.mjs
 *
 * Idempotent catalogue writes. The one rule that matters: **never DELETE a
 * places row.** Wishlists and future bookmarks point at places.id, so a re-run
 * must update in place
 * (`on conflict (external_ref) where external_ref is not null do update`; the
 * index_predicate from 0023 is mandatory or Postgres answers SQLSTATE 42P10).
 * Only the venue's own place_images children are replaced, inside the same
 * transaction as the parent update.
 */

import pg from 'pg';
import { ENUM_COLUMNS } from './enums.mjs';

export class DatabaseError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'DatabaseError';
    this.code = code;
    this.cause = cause;
  }
}

const PLACES_COLUMNS = [
  'name',
  'category',
  'description',
  'city',
  'area',
  'address',
  'lat',
  'lng',
  'price_level',
  'avg_cost_inr',
  'rating',
  'moods',
  'tags',
  'timings',
  'booking_url',
  'cover_url',
  'source',
  'external_ref',
  'is_active',
];

/**
 * COALESCE keeps a column when the dataset says nothing about it (null), so an
 * incomplete city file can never blank out curated data that already exists.
 * Arrays/enum/scalars the dataset owns outright: moods, tags, is_active, source.
 */
const UPDATE_ASSIGNMENTS = [
  'name = excluded.name',
  'category = excluded.category',
  'description = coalesce(excluded.description, places.description)',
  'city = excluded.city',
  'area = coalesce(excluded.area, places.area)',
  'address = coalesce(excluded.address, places.address)',
  'lat = coalesce(excluded.lat, places.lat)',
  'lng = coalesce(excluded.lng, places.lng)',
  'price_level = coalesce(excluded.price_level, places.price_level)',
  'avg_cost_inr = coalesce(excluded.avg_cost_inr, places.avg_cost_inr)',
  'rating = coalesce(excluded.rating, places.rating)',
  'moods = excluded.moods',
  'tags = excluded.tags',
  'timings = coalesce(excluded.timings, places.timings)',
  'booking_url = coalesce(excluded.booking_url, places.booking_url)',
  'cover_url = coalesce(excluded.cover_url, places.cover_url)',
  'source = excluded.source',
  'is_active = excluded.is_active',
  'updated_at = now()',
];

/** Column → $placeholder index, used by the adoption path below. */
const VALUE_INDEX = new Map(PLACES_COLUMNS.map((column, i) => [column, i + 1]));

/**
 * Some catalogues predate `external_ref`: rows imported by
 * `supabase/seed/seed_all_places.sql` carry the same city + name with a null ref, so
 * `on conflict (external_ref)` cannot see them and a plain UPSERT would mint a second
 * row for the same venue. When exactly one untagged row matches (city, name) the loader
 * stamps the ref onto that row instead of inserting one: the live id survives, wishlists
 * keep working, and no places row is ever deleted. Two or more matches means the
 * catalogue is already ambiguous, so the loader reports it rather than guessing;
 * `--adopt-untagged=false` opts out.
 */
export const FIND_UNTAGGED_SQL =
  'select id from public.places ' +
  'where external_ref is null ' +
  'and lower(btrim(city)) = lower(btrim($1)) ' +
  'and lower(btrim(name)) = lower(btrim($2)) ' +
  'order by created_at, id';

/**
 * The same SET list as the UPSERT, addressed by column placeholder instead of
 * `excluded.`, plus the ref stamp. `where … external_ref is null` keeps it honest: it can
 * only claim a row the UPSERT was blind to.
 * @returns {{sql: string, values: (venue: object, coverKey: string, id: string) => unknown[]}}
 */
export function buildAdoptPlacesSql() {
  const setExprs = UPDATE_ASSIGNMENTS.map((assignment) => {
    const [target, expr] = assignment.split(' = ');
    const column = expr.startsWith('excluded.')
      ? expr.slice('excluded.'.length)
      : expr.startsWith('coalesce(excluded.')
        ? expr.slice('coalesce(excluded.'.length).split(',')[0]
        : null;
    if (!column) return assignment; // e.g. `updated_at = now()`
    const ref = `$${VALUE_INDEX.get(column)}`;
    return expr.startsWith('coalesce(')
      ? `${target} = coalesce(${ref}, places.${target})`
      : `${target} = ${ref}`;
  });
  setExprs.push(`external_ref = $${VALUE_INDEX.get('external_ref')}`);
  return {
    sql:
      'update public.places set ' +
      setExprs.join(', ') +
      ' where id = $20 and external_ref is null returning id',
    values: (venue, coverKey, id) => [...paramValues(venue, coverKey), id],
  };
}

/**
 * The statement, built in one place so the dry run prints what the live run runs.
 * `places_external_ref_key` (0023) is partial, therefore the ON CONFLICT target
 * must repeat `where external_ref is not null`.
 * @returns {{sql: string, columns: string[]}}
 */
export function buildUpsertPlacesSql() {
  const placeholders = PLACES_COLUMNS.map((_, i) =>
    PLACES_COLUMNS[i] === 'timings' ? `$${i + 1}::jsonb` : `$${i + 1}`,
  );
  return {
    columns: PLACES_COLUMNS,
    sql:
      `insert into public.places (${PLACES_COLUMNS.join(', ')})\n` +
      `values (${placeholders.join(', ')})\n` +
      'on conflict (external_ref) where external_ref is not null\n' +
      `do update set ${UPDATE_ASSIGNMENTS.join(',\n  ')}\n` +
      'returning id, (xmax = 0) as inserted',
  };
}

/** The relative object key is what the app resolves against EXPO_PUBLIC_CDN_URL. */
function paramValues(venue, coverKey) {
  return [
    venue.name,
    venue.category,
    venue.description,
    venue.city,
    venue.area,
    venue.address,
    venue.lat,
    venue.lng,
    venue.priceLevel,
    venue.avgCostInr,
    venue.rating,
    venue.moods,
    venue.tags,
    venue.timings === null || venue.timings === undefined ? null : JSON.stringify(venue.timings),
    venue.bookingUrl,
    coverKey,
    venue.source,
    venue.externalRef,
    venue.isActive,
  ];
}

/**
 * @param {{url: string}} cfg
 */
export function createPool(cfg) {
  if (!cfg.url) {
    throw new DatabaseError(
      'db_url_missing',
      'no Postgres URL: set SUPABASE_DB_URL (or DATABASE_URL), or pass --skip-db for an images-only run.',
    );
  }
  return new pg.Pool({
    connectionString: cfg.url,
    max: 2,
    application_name: 'relationos-venue-loader',
  });
}

/**
 * Cheap pre-flight: the tables exist and the live enum labels still match
 * src/enums.mjs. Better to fail here than halfway through 160 uploads.
 * @param {import('pg').PoolClient} client
 */
export async function assertSchema(client) {
  const tables = await client.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' and table_name = any($1)`,
    [['places', 'place_images']],
  );
  if (tables.rows.length !== 2) {
    throw new DatabaseError(
      'schema_missing',
      `public.places / public.place_images not found (got ${tables.rows.map((r) => r.table_name).join(', ') || 'nothing'}); ` +
        'has the local Supabase stack been migrated?',
    );
  }
  const index = await client.query(
    `select indexname, indexdef from pg_indexes
      where schemaname = 'public' and tablename = 'places' and indexname = 'places_external_ref_key'`,
  );
  if (index.rowCount === 0) {
    throw new DatabaseError(
      'index_missing',
      'places_external_ref_key is absent — migration 0023 has not been applied, so the ' +
        'ON CONFLICT (external_ref) WHERE arbiter would fail with SQLSTATE 42P10.',
    );
  }
  const mismatches = [];
  for (const spec of ENUM_COLUMNS) {
    const res = await client.query(`select enum_range(null::${spec.type})::text[] as labels`);
    const labels = res.rows[0]?.labels ?? [];
    const missing = spec.values.filter((v) => !labels.includes(v));
    if (missing.length) mismatches.push(`${spec.type} lacks ${missing.join(', ')}`);
  }
  if (mismatches.length) {
    throw new DatabaseError(
      'enum_drift',
      `database enums drifted from tools/venue-loader/src/enums.mjs: ${mismatches.join('; ')}`,
    );
  }
  return { ok: true };
}

/**
 * The untagged row this run may adopt, or none when the plain UPSERT is the right move.
 * @param {import('pg').PoolClient} client
 * @param {object} venue
 * @returns {Promise<{id: string | null, ambiguous: number}>}
 */
async function findAdoptableId(client, venue) {
  const found = await client.query(FIND_UNTAGGED_SQL, [venue.city, venue.name]);
  if (found.rowCount === 0) return { id: null, ambiguous: 0 };
  if (found.rowCount > 1) return { id: null, ambiguous: found.rowCount };
  return { id: found.rows[0].id, ambiguous: 0 };
}

/**
 * Upsert one venue in its own transaction.
 * @param {import('pg').Pool} pool
 * @param {object} venue normalized venue
 * @param {{coverKey: string | null, galleryKeys: Array<{key: string, position: number}>,
 * reconcile?: boolean, adoptUntagged?: boolean}} images
 * `reconcile: false` leaves place_images untouched (used when a run published
 * no objects for this venue, so it must not empty an existing gallery).
 * `adoptUntagged: false` skips the (city, name) adoption probe entirely.
 * @returns {Promise<{id: string, inserted: boolean, adopted: boolean, ambiguous: number}>}
 */
export async function upsertVenue(pool, venue, images) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { sql } = buildUpsertPlacesSql();
    let row = null;
    let adopted = false;
    let ambiguous = 0;

    // Adoption first: a seeded row with the same (city, name) and a null ref is the same
    // venue, and stamping it beats inserting a twin the conflict target cannot even see.
    if (images.adoptUntagged !== false) {
      const probe = await findAdoptableId(client, venue);
      ambiguous = probe.ambiguous;
      if (probe.id) {
        const adopt = buildAdoptPlacesSql();
        const claimed = await client.query(
          adopt.sql,
          adopt.values(venue, images.coverKey, probe.id),
        );
        if (claimed.rowCount === 1) {
          row = claimed.rows[0];
          adopted = true;
        }
      }
    }

    if (!row) {
      const res = await client.query(sql, paramValues(venue, images.coverKey));
      row = res.rows[0];
    }

    if (!row) {
      throw new DatabaseError('upsert_missed', `no row returned for ${venue.externalRef}`);
    }

    if (images.reconcile !== false) {
      // Children only: the parent places row is never deleted.
      await client.query('delete from public.place_images where place_id = $1', [row.id]);
      for (const image of images.galleryKeys) {
        await client.query(
          'insert into public.place_images (place_id, url, position) values ($1, $2, $3)',
          [row.id, image.key, image.position],
        );
      }
    }
    await client.query('commit');
    return {
      id: row.id,
      inserted: adopted ? false : row.inserted === true,
      adopted,
      ambiguous,
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    if (err instanceof DatabaseError) throw err;
    if (err.code === '42P10') {
      throw new DatabaseError(
        'conflict_arbiter',
        'SQLSTATE 42P10: the ON CONFLICT target did not match places_external_ref_key. ' +
          'The partial index predicate "where external_ref is not null" must be repeated.',
        err,
      );
    }
    throw new DatabaseError('write_failed', `${venue.externalRef}: ${err.message}`, err);
  } finally {
    client.release();
  }
}

/** Read-back used by tests and by --verify (never mutates). */
export async function readVenue(pool, externalRef) {
  const res = await pool.query(
    `select p.id, p.name, p.category::text as category, p.city,
            p.moods::text[] as moods, p.tags, p.cover_url, p.external_ref,
            p.is_active, p.updated_at, p.timings, p.description, p.area, p.rating, p.price_level,
            coalesce(
              (select json_agg(json_build_object('url', i.url, 'position', i.position)
                         order by i.position)
                 from public.place_images i where i.place_id = p.id),
              '[]'::json
            ) as images
       from public.places p
      where p.external_ref = $1`,
    [externalRef],
  );
  return res.rows[0] ?? null;
}
