/**
 * tests/postgres.test.mjs — the idempotency contract, against real Postgres.
 *
 * Opt in with VENUE_LOADER_TEST_PG_URL pointing at a **throwaway** database — the
 * shared local Supabase stack belongs to another workstream, so this suite never
 * touches it. The schema comes from the repo's own migrations: 0001 for the
 * tables/enums, and the E5 block of 0023 for `external_ref` plus its partial
 * unique index, so the index the loader's ON CONFLICT targets is the real one.
 *
 * What is pinned:
 *   · a second load updates in place — one row, same id, no duplicate
 *   · the parent places row is never deleted; only its place_images children move
 *   · omitting the index predicate really is SQLSTATE 42P10
 *   · an enum value outside the DB type fails, and fails inside a rolled-back tx
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import pg from 'pg';

import { buildUpsertPlacesSql, readVenue, upsertVenue } from '../src/db.mjs';
import { loadDatasetFile } from '../src/loader.mjs';
import { startPostgres } from './helpers.mjs';

const MIGRATIONS = path.join(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  '..',
  '..',
  'supabase',
  'migrations',
);
const PUNE = path.join(fileURLToPath(new URL('.', import.meta.url)), '..', 'datasets', 'pune.json');

/** 0023 §E5: alter + backfill + the partial unique index. Slice it out verbatim. */
function externalRefMigration(sql0023) {
  const start = sql0023.indexOf('alter table public.places add column if not exists external_ref');
  const end = sql0023.indexOf('create unique index if not exists places_external_ref_key');
  const tail = sql0023.slice(end, sql0023.indexOf(';', end) + 1);
  assert.ok(start > -1 && end > start, '0023 E5 block moved; update this test');
  return sql0023.slice(start, end) + tail;
}

/** @returns {Promise<{pool: pg.Pool, stop: () => void} | null>} */
async function database(t) {
  const started = await startPostgres();
  if (!started) {
    t.skip('no throwaway Postgres available (set VENUE_LOADER_TEST_PG_URL or run docker)');
    return null;
  }
  const pool = new pg.Pool({ connectionString: started.url, max: 1 });
  const client = await pool.connect();
  try {
    const sql0001 = await fs.readFile(path.join(MIGRATIONS, '0001_places.sql'), 'utf8');
    const files = await fs.readdir(MIGRATIONS);
    const ref23 = files.find((f) => f.startsWith('0023'));
    const sql0023 = await fs.readFile(path.join(MIGRATIONS, ref23), 'utf8');
    await client.query('begin');
    await client.query(sql0001);
    await client.query(externalRefMigration(sql0023));
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  // Rows are removed so the idempotency assertions hold on a re-run, while
  // anything the loader does not own (other external_refs) is left alone.
  await pool.query('delete from public.places');
  await pool.query('delete from public.place_images');
  return { pool, stop: started.stop, url: started.url };
}

const imagesFor = (venue) => ({
  coverKey: venue.images.cover?.key ?? null,
  thumbKey: venue.images.thumb?.key ?? null,
  galleryKeys: venue.images.gallery.map((g) => ({ key: g.key, position: g.position })),
  optional: venue.images.optional === true,
});

test('a full load creates the catalogue, and re-running it changes no row count', async (t) => {
  const db = await database(t);
  if (!db) return;
  try {
    const { dataset } = await loadDatasetFile(PUNE);
    assert.equal(dataset.venues.length, 41);

    const first = [];
    for (const venue of dataset.venues) {
      first.push(await upsertVenue(db.pool, venue, imagesFor(venue)));
    }
    assert.equal(first.filter((r) => r.inserted).length, 41, 'first pass must insert all 41');
    assert.equal(new Set(first.map((r) => r.id)).size, 41, 'ids must be distinct');

    const countOf = async () =>
      (await db.pool.query('select count(*)::int as n from public.places')).rows[0].n;
    const galleryCount = async () =>
      (await db.pool.query('select count(*)::int as n from public.place_images')).rows[0].n;
    assert.equal(await countOf(), 41);
    const galleryBefore = await galleryCount();
    assert.equal(
      galleryBefore,
      dataset.venues.reduce((n, v) => n + v.images.gallery.length, 0),
      'place_images must hold exactly the declared gallery objects',
    );
    assert.ok(galleryBefore > 70, `suspiciously few gallery rows: ${galleryBefore}`);

    // Second pass: same rows, same ids, nothing duplicated, gallery not doubled.
    const idsBefore = (
      await db.pool.query('select id, external_ref from public.places order by external_ref')
    ).rows;
    for (const venue of dataset.venues) {
      const again = await upsertVenue(db.pool, venue, imagesFor(venue));
      assert.equal(again.inserted, false, `${venue.externalRef} inserted twice`);
      assert.equal(
        again.id,
        first[dataset.venues.indexOf(venue)].id,
        `${venue.externalRef} lost its id`,
      );
    }
    assert.equal(await countOf(), 41, 'a re-run must not create rows');
    assert.equal(
      await galleryCount(),
      galleryBefore,
      'place_images must be reconciled, not appended',
    );
    const idsAfter = (
      await db.pool.query('select id, external_ref from public.places order by external_ref')
    ).rows;
    assert.deepEqual(idsAfter, idsBefore, 'every places row survived the re-run untouched');

    // Relative keys only, and they are the keys the loader printed.
    const stored = await readVenue(db.pool, 'pune-vohuman-cafe');
    assert.equal(stored.cover_url, 'places/pune/vohuman_cafe/cover.webp');
    assert.deepEqual(
      stored.images.map((i) => `${i.position}:${i.url}`),
      ['1:places/pune/vohuman_cafe/gallery_1.webp', '2:places/pune/vohuman_cafe/gallery_2.webp'],
    );
    const absolute = await db.pool.query(
      `select count(*)::int as n from places
        where cover_url like 'http://%' or cover_url like 'https://%' or cover_url like '//%'`,
    );
    assert.equal(absolute.rows[0].n, 0, 'cover_url must store a relative object key');
  } finally {
    await db.pool.end();
    db.stop();
  }
});

test('a curated edit updates in place; a null field does not erase the old value', async (t) => {
  const db = await database(t);
  if (!db) return;
  try {
    const { dataset } = await loadDatasetFile(PUNE);
    const venue = dataset.venues.find((v) => v.externalRef === 'pune-pimlico');
    const created = await upsertVenue(
      db.pool,
      { ...venue, timings: { mon: '11–23' } },
      imagesFor(venue),
    );
    const before = await readVenue(db.pool, venue.externalRef);
    assert.equal(before.timings && before.timings.mon, '11–23');

    // Same venue, no timings supplied → the JSONB column keeps its value.
    const updated = await upsertVenue(db.pool, { ...venue, timings: null }, imagesFor(venue));
    assert.equal(updated.id, created.id);
    const after = await readVenue(db.pool, venue.externalRef);
    assert.deepEqual(after.timings, { mon: '11–23' }, 'a null timings must not wipe curated data');
    assert.equal(after.cover_url, before.cover_url);

    // A changed mood list *is* authoritative: the dataset owns moods.
    const edited = await upsertVenue(
      db.pool,
      { ...venue, moods: ['romantic', 'trending'] },
      imagesFor(venue),
    );
    assert.equal(edited.id, created.id);
    assert.deepEqual((await readVenue(db.pool, venue.externalRef)).moods.sort(), [
      'romantic',
      'trending',
    ]);
  } finally {
    await db.pool.end();
    db.stop();
  }
});

test('reconciling gallery rows never deletes the parent place', async (t) => {
  const db = await database(t);
  if (!db) return;
  try {
    const { dataset } = await loadDatasetFile(PUNE);
    const venue = dataset.venues.find((v) => v.externalRef === 'pune-boteco');
    const full = await upsertVenue(db.pool, venue, imagesFor(venue));
    assert.equal(
      (
        await db.pool.query('select count(*)::int as n from place_images where place_id = $1', [
          full.id,
        ])
      ).rows[0].n,
      2,
    );
    // A later run whose bucket lost one gallery file: children shrink, parent lives.
    const shrunk = await upsertVenue(db.pool, venue, {
      ...imagesFor(venue),
      galleryKeys: imagesFor(venue).galleryKeys.slice(0, 1),
    });
    assert.equal(shrunk.id, full.id);
    assert.equal(
      (
        await db.pool.query('select count(*)::int as n from place_images where place_id = $1', [
          full.id,
        ])
      ).rows[0].n,
      1,
    );
    assert.equal((await readVenue(db.pool, venue.externalRef)).name, 'Boteco');
    assert.equal(
      (await db.pool.query('select count(*)::int as n from places where id = $1', [full.id]))
        .rows[0].n,
      1,
      'the places row must survive gallery reconciliation',
    );
  } finally {
    await db.pool.end();
    db.stop();
  }
});

test('two real defects: 42P10 without the predicate, and a rejected enum', async (t) => {
  const db = await database(t);
  if (!db) return;
  try {
    const { dataset } = await loadDatasetFile(PUNE);
    const venue = dataset.venues[0];
    const { sql } = buildUpsertPlacesSql();
    const values = [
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
      venue.timings ? JSON.stringify(venue.timings) : null,
      venue.bookingUrl,
      venue.images.cover?.key ?? null,
      venue.source,
      venue.externalRef,
      venue.isActive,
    ];

    // The predicate is load-bearing: dropping it is the exact bug 0023 causes.
    const stripped = sql.replace('where external_ref is not null\n', '');
    assert.notEqual(stripped, sql, 'the built statement no longer matches this replacement');
    await assert.rejects(
      () => db.pool.query(stripped, values),
      (error) => {
        assert.equal(error.code, '42P10', `expected SQLSTATE 42P10, got ${error.code}`);
        return true;
      },
    );
    // …and the real statement works on the same data.
    await db.pool.query(sql, values);

    // An enum value outside mood_tag fails at the database, and the transaction
    // rolls back so no half-written place row is left behind.
    await assert.rejects(
      () =>
        upsertVenue(
          db.pool,
          { ...venue, name: 'Nope', externalRef: 'pune-nope', moods: ['vibey'] },
          {
            coverKey: null,
            galleryKeys: [],
          },
        ),
      (error) => {
        assert.equal(error.code, 'write_failed');
        assert.equal(
          error.cause.code,
          '22P02',
          `expected invalid_text_representation, got ${error.cause.code}`,
        );
        return true;
      },
    );
    assert.equal(
      (
        await db.pool.query('select count(*)::int as n from places where external_ref = $1', [
          'pune-nope',
        ])
      ).rows[0].n,
      0,
      'a rolled-back upsert must leave no row',
    );
  } finally {
    await db.pool.end();
    db.stop();
  }
});

/**
 * The seeded-catalogue case: supabase/seed/seed_all_places.sql created its places rows
 * before 0023 introduced external_ref, so those rows are invisible to
 * `on conflict (external_ref)` and a naive UPSERT would mint a twin for every venue.
 */
async function seedUntagged(db, venue, extra = {}) {
  const res = await db.pool.query(
    `insert into public.places (name, category, city, area, moods, description)
     values ($1, $2::place_category, $3, $4, $5::mood_tag[], $6)
     returning id`,
    [
      venue.name,
      venue.category,
      venue.city,
      extra.area ?? 'Camp',
      (extra.moods ?? ['chill']).map(String),
      extra.description ?? null,
    ],
  );
  return res.rows[0].id;
}

const countPune = async (db) =>
  (
    await db.pool.query(
      "select count(*)::int as n from public.places where city = 'Pune' and name = $1",
      ['Vohuman Cafe'],
    )
  ).rows[0].n;

test('a seeded row with no external_ref is adopted instead of duplicated', async (t) => {
  const db = await database(t);
  if (!db) return;
  try {
    const { dataset } = await loadDatasetFile(PUNE);
    const venue = dataset.venues.find((v) => v.externalRef === 'pune-vohuman-cafe');
    assert.ok(venue, 'pune.json must still carry Vohuman Cafe');
    const seededId = await seedUntagged(db, venue);

    const first = await upsertVenue(db.pool, venue, imagesFor(venue));
    assert.equal(first.adopted, true, 'the untagged row must be adopted');
    assert.equal(first.inserted, false);
    assert.equal(first.id, seededId, 'the live places.id must survive (wishlists point at it)');
    assert.equal(await countPune(db), 1, 'adoption must not create a twin');

    const stored = await readVenue(db.pool, 'pune-vohuman-cafe');
    assert.equal(stored.id, seededId);
    assert.equal(stored.cover_url, 'places/pune/vohuman_cafe/cover.webp');
    assert.deepEqual(
      stored.images.map((i) => i.url),
      venue.images.gallery.map((g) => g.key),
      'gallery rows must land on the adopted row',
    );

    // Second pass: the row now carries the ref, so the plain UPSERT owns it.
    const again = await upsertVenue(db.pool, venue, imagesFor(venue));
    assert.equal(again.adopted, false, 'nothing left to adopt');
    assert.equal(again.inserted, false);
    assert.equal(again.id, seededId);
    assert.equal(await countPune(db), 1);

    // A curated edit travels through the adopted row, and never re-opens a twin.
    const edited = { ...venue, rating: 4.9, moods: ['romantic', 'chill'] };
    const third = await upsertVenue(db.pool, edited, imagesFor(edited));
    assert.equal(third.id, seededId);
    const after = await readVenue(db.pool, 'pune-vohuman-cafe');
    assert.equal(Number(after.rating), 4.9);
    assert.deepEqual(after.moods, ['romantic', 'chill']);
    assert.equal(await countPune(db), 1);
  } finally {
    await db.pool.end();
    db.stop();
  }
});

test('two untagged twins are reported, not guessed; --adopt-untagged=off never probes', async (t) => {
  const db = await database(t);
  if (!db) return;
  try {
    const { dataset } = await loadDatasetFile(PUNE);
    const venue = dataset.venues.find((v) => v.externalRef === 'pune-aga-khan-palace');
    const twins = [await seedUntagged(db, venue), await seedUntagged(db, venue)];

    const outcome = await upsertVenue(db.pool, venue, imagesFor(venue));
    assert.equal(outcome.ambiguous, 2, 'the loader must say it could not choose');
    assert.ok(!twins.includes(outcome.id), 'an ambiguous twin must not be adopted');
    const rows = (
      await db.pool.query('select id, external_ref from public.places where city = $1', ['Pune'])
    ).rows;
    assert.equal(rows.filter((r) => r.external_ref === venue.externalRef).length, 1);
    for (const twin of twins) {
      const kept = rows.find((r) => r.id === twin);
      assert.equal(kept.external_ref, null, 'the twins are left exactly as found');
    }
    assert.equal(
      (await db.pool.query('select count(*)::int as n from public.places')).rows[0].n,
      3,
      'two twins + one loader row',
    );

    // opt out: same starting state, plain UPSERT behaviour
    await db.pool.query("delete from public.places where external_ref = 'pune-aga-khan-palace'");
    const off = await upsertVenue(db.pool, venue, { ...imagesFor(venue), adoptUntagged: false });
    assert.equal(off.inserted, true, 'off = insert, no adoption');
    assert.equal(off.adopted, false);
    assert.equal(off.ambiguous, 0);
  } finally {
    await db.pool.end();
    db.stop();
  }
});
