/**
 * tests/slug.test.mjs — the 0023 external_ref formula, exactly.
 *
 * If the loader's slug and the migration's slug disagree by one character, a
 * re-run inserts a duplicate place instead of updating the first one. Two layers:
 * a golden table derived from the SQL semantics, plus — when a Postgres is
 * reachable — the real expression run over the real strings.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { cityKeyFor, externalRefFor, objectKey } from '../src/slug.mjs';
import { validateDataset } from '../src/schema.mjs';
import { startPostgres } from './helpers.mjs';

const DATASET = path.join(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  'datasets',
  'pune.json',
);

// btrim(lower(regexp_replace(coalesce(city,'') || '-' || coalesce(name,''),
//                            '[^a-zA-Z0-9]+', '-', 'g')), '-')
const GOLDEN = [
  ['Pune', 'Vohuman Cafe', 'pune-vohuman-cafe'],
  ['Pune', "Prem's", 'pune-prem-s'],
  ['Pune', 'Elephant & Co.', 'pune-elephant-co'],
  ['Pune', 'Marz-O-Rin', 'pune-marz-o-rin'],
  ['Pune', '11 East Street Cafe', 'pune-11-east-street-cafe'],
  ['Pune', "L'Apicio", 'pune-l-apicio'],
  ['Pune', 'Fort JadhavGADH', 'pune-fort-jadhavgadh'],
  ['Pune', '  spaced  out  ', 'pune-spaced-out'],
  ['Pune', 'Trailing Hyphen-', 'pune-trailing-hyphen'],
  ['Pune', 'A--B', 'pune-a-b'],
  // Non-ASCII is *not* transliterated: it is a separator run.
  ['Pune', 'Ünïcode Café', 'pune-n-code-caf'],
  ['Pune', 'emoji 🎉 party', 'pune-emoji-party'],
  // Everything stripped → the city survives, so a garbage name cannot yield NULL.
  ['Pune', '!!!', 'pune'],
  ['', 'Name', 'name'],
  ['Pune', '', 'pune'],
  ['Navi Mumbai', 'The  City (Centre)', 'navi-mumbai-the-city-centre'],
  // Both empty → '' → NULLIF(…, '') → NULL, which the partial index ignores.
  ['', '', null],
];

test('externalRefFor reproduces the 0023 slug semantics', () => {
  for (const [city, name, expected] of GOLDEN) {
    assert.equal(externalRefFor(city, name), expected, `externalRefFor(${city}, ${name})`);
  }
});

test('cityKeyFor and objectKey build places/<city>/<slug>/<file>', () => {
  assert.equal(cityKeyFor('Pune'), 'pune');
  assert.equal(cityKeyFor('Navi Mumbai'), 'navi-mumbai');
  assert.equal(cityKeyFor('Bengaluru  '), 'bengaluru');
  assert.throws(() => cityKeyFor('!!!'), /would be empty/);
  assert.equal(
    objectKey('pune', 'vohuman_cafe', 'cover.webp'),
    'places/pune/vohuman_cafe/cover.webp',
  );
});

test('every Pune venue carries its own derived slug', async () => {
  const raw = JSON.parse(await fs.readFile(DATASET, 'utf8'));
  const { ok, errors, dataset } = validateDataset(raw, { datasetPath: 'pune.json' });
  assert.ok(ok, `dataset invalid:\n${errors.join('\n')}`);
  for (const venue of dataset.venues) {
    assert.equal(
      venue.externalRef,
      externalRefFor(venue.city, venue.name),
      `${venue.name} drifted from the 0023 formula`,
    );
  }
});

test('Postgres computes exactly the same slug (skips when unreachable)', async (t) => {
  const pg = await startPostgres();
  if (!pg) {
    t.skip('no Postgres reachable — start docker or set VENUE_LOADER_TEST_PG_URL');
    return;
  }
  let pool;
  try {
    const { createPool } = await import('../src/db.mjs');
    pool = createPool({ url: pg.url });

    const rows = GOLDEN.map(([city, name]) => [city, name]);
    const raw = JSON.parse(await fs.readFile(DATASET, 'utf8'));
    for (const venue of raw.venues) rows.push([raw.city, venue.name]);

    const tuples = rows.map((_, i) => `($${i * 2 + 1}::text, $${i * 2 + 2}::text)`).join(', ');
    const computed = await pool.query(
      `with input(city, name) as (values ${tuples})
        select nullif(
                 btrim(
                   lower(
                     regexp_replace(coalesce(city, '') || '-' || coalesce(name, ''),
                                    '[^a-zA-Z0-9]+', '-', 'g')
                   ),
                   '-'
                 ),
                 ''
               ) as slug
          from input`,
      rows.flat(),
    );
    assert.equal(computed.rowCount, rows.length);

    const mismatches = computed.rows
      .map((row, i) => ({
        sql: row.slug,
        js: externalRefFor(rows[i][0], rows[i][1]),
        input: rows[i],
      }))
      .filter((c) => c.sql !== c.js)
      .map(
        (c) =>
          `${JSON.stringify(c.input)}: sql=${JSON.stringify(c.sql)} js=${JSON.stringify(c.js)}`,
      );
    assert.deepEqual(mismatches, [], 'the JS slug drifted from Postgres');
  } finally {
    await pool?.end();
    pg.stop();
  }
});
