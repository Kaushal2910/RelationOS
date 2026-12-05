/**
 * tests/schema.test.mjs — the Pune dataset must be clean, and the validator must
 * actually catch the ways a hand-edited city file goes wrong.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { validateDataset } from '../src/schema.mjs';
import { MOOD_TAGS, PLACE_CATEGORIES, EXTERNAL_REF_CONFLICT_TARGET } from '../src/enums.mjs';
import { externalRefFor } from '../src/slug.mjs';

const TOOL_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATASET = path.join(TOOL_ROOT, 'datasets', 'pune.json');
const MIGRATIONS = path.resolve(TOOL_ROOT, '..', '..', 'supabase', 'migrations');

async function readJson() {
  await fs.stat(DATASET);
  return JSON.parse(await fs.readFile(DATASET, 'utf8'));
}

test('pune.json loads and passes schema + enum validation', async () => {
  const raw = await readJson();
  const { ok, errors, warnings, dataset } = validateDataset(raw, { datasetPath: 'pune.json' });
  assert.deepEqual(errors, [], `unexpected validation errors:\n${errors.join('\n')}`);
  assert.equal(ok, true);
  assert.equal(warnings.length, 0, `unexpected warnings:\n${warnings.join('\n')}`);

  assert.equal(dataset.city, 'Pune');
  assert.equal(dataset.cityKey, 'pune');
  assert.equal(dataset.venues.length, 41, 'the legacy seeds hold 41 curated Pune venues');
});

test('all 41 venues: valid enums, unique external_refs, 0023 slugs', async () => {
  const raw = await readJson();
  const { dataset } = validateDataset(raw, { datasetPath: 'pune.json' });
  const venues = dataset.venues;

  // Every venue from the legacy python seed is present, including the 41st.
  const missing = [
    'Fort JadhavGADH',
    'Cafe Goodluck',
    'Daily All Day',
    'Marz-O-Rin',
    'Kala Kollective',
  ].filter((name) => !venues.some((v) => v.name === name));
  assert.deepEqual(missing, [], `venues dropped during migration: ${missing.join(', ')}`);

  const invalidCategory = venues.filter((v) => !PLACE_CATEGORIES.includes(v.category));
  assert.deepEqual(
    invalidCategory.map((v) => `${v.name}:${v.category}`),
    [],
    'invalid place_category',
  );

  const invalidMoods = venues.flatMap((v) => v.moods.filter((m) => !MOOD_TAGS.includes(m)));
  assert.deepEqual(invalidMoods, [], 'invalid mood_tag values survived into the dataset');

  // The five venues the brief calls out must have been sanitised, not deleted.
  for (const name of [
    'Cafe Goodluck',
    'Daily All Day',
    'Marz-O-Rin',
    'Kala Kollective',
    'Fort JadhavGADH',
  ]) {
    const venue = venues.find((v) => v.name === name);
    assert.ok(venue, `${name} is missing`);
    assert.ok(venue.moods.length > 0, `${name} lost every mood`);
    assert.ok(venue.curation, `${name} should record what was rewritten`);
    for (const mood of venue.curation.replacedMoods ?? []) {
      assert.equal(MOOD_TAGS.includes(mood), false, `${name}: "${mood}" was never invalid`);
    }
  }

  const refs = venues.map((v) => v.externalRef);
  assert.equal(new Set(refs).size, refs.length, 'duplicate external_ref in the dataset');
  assert.equal(refs.filter((r) => !r).length, 0, 'null external_ref');

  const city = dataset.city;
  const wrong = venues.filter((v) => v.externalRef !== externalRefFor(city, v.name));
  assert.deepEqual(
    wrong.map((v) => `${v.name}: ${v.externalRef}`),
    [],
    'external_ref must equal the 0023 slug formula',
  );
  assert.equal(
    refs.every((r) => r.startsWith('pune-')),
    true,
    'every Pune ref is city-prefixed',
  );
});

test('object keys are relative, and follow places/<city>/<slug>/*.webp', async () => {
  const raw = await readJson();
  const { dataset } = validateDataset(raw, { datasetPath: 'pune.json' });
  const keys = dataset.venues
    .flatMap((v) => [
      v.images.cover?.key,
      v.images.thumb?.key,
      ...v.images.gallery.map((g) => g.key),
    ])
    .filter(Boolean);
  // 40 venues publish cover + thumb + 2 gallery renditions; Prem's and
  // Tales & Spirits lost one gallery file each (the .jpg was an HTML error page),
  // and Fort JadhavGADH ships no photography yet.
  assert.equal(keys.length, 158, `object-key inventory changed: ${keys.length}`);
  for (const key of keys.filter(Boolean)) {
    assert.match(key, /^places\/pune\/[a-z0-9_]+\/(cover|thumb|gallery_\d)\.webp$/);
    assert.equal(/^(https?:)?\/\//.test(key), false, 'keys must be relative, not URLs');
  }
  // The 41 venue folders are unique, so no key collides across the city.
  assert.equal(new Set(keys).size, keys.length, 'duplicate object key');
});

test('the UPSERT statement carries the 0023 partial-index predicate', async () => {
  const { buildUpsertPlacesSql } = await import('../src/db.mjs');
  const { sql } = buildUpsertPlacesSql();
  assert.equal(
    EXTERNAL_REF_CONFLICT_TARGET,
    'on conflict (external_ref) where external_ref is not null',
  );
  assert.ok(sql.includes(EXTERNAL_REF_CONFLICT_TARGET), 'built SQL missing the conflict target');
  // Without the predicate Postgres rejects the arbiter with SQLSTATE 42P10, so the
  // index predicate has to survive into the statement that actually runs.
  assert.match(
    sql,
    /on conflict \(external_ref\) where external_ref is not null\n\s*do update set/,
    'ON CONFLICT must repeat the partial-index predicate',
  );
  assert.doesNotMatch(sql, /delete from public\.places/, 'the loader must never delete a place');
});

test('the adoption statement assigns exactly the same columns as the UPSERT', async () => {
  const { buildUpsertPlacesSql, buildAdoptPlacesSql, FIND_UNTAGGED_SQL } =
    await import('../src/db.mjs');
  const between = (text, from) => {
    const a = text.indexOf(from);
    const stops = [text.indexOf('returning', a), text.indexOf(' where ', a)].filter((n) => n > a);
    return text.slice(a, stops.length ? Math.min(...stops) : text.length);
  };
  const targets = (text) =>
    [...between(text, ' set ').matchAll(/([a-z_]+) = /g)]
      .map((m) => m[1])
      .filter((column) => column !== 'updated_at')
      .sort();

  const upsert = buildUpsertPlacesSql().sql;
  const adopt = buildAdoptPlacesSql().sql;
  const assigned = targets(upsert);
  assert.ok(assigned.includes('name') && assigned.includes('cover_url'), 'UPSERT SET list moved');
  // The UPSERT cannot set its own conflict target; adoption must stamp it.
  assert.deepEqual(
    targets(adopt),
    [...assigned, 'external_ref'].sort(),
    'adoption must write the same columns plus the ref',
  );
  assert.match(adopt, /where id = \$20 and external_ref is null/);
  assert.match(FIND_UNTAGGED_SQL, /external_ref is null/);
  // (city, name) have to be compared with the same normalisation the seed used, and
  // only untagged rows may ever be claimed.
  assert.ok(FIND_UNTAGGED_SQL.includes(`lower(btrim(city)) = lower(btrim($1))`), FIND_UNTAGGED_SQL);
  assert.ok(FIND_UNTAGGED_SQL.includes(`lower(btrim(name)) = lower(btrim($2))`), FIND_UNTAGGED_SQL);
  assert.doesNotMatch(adopt + FIND_UNTAGGED_SQL, /delete from public.places/i);
});

test('enums and the slug regex still match the migrations (skip without the checkout)', async () => {
  let sql0001;
  let sql0023;
  try {
    sql0001 = await fs.readFile(path.join(MIGRATIONS, '0001_places.sql'), 'utf8');
    const files = await fs.readdir(MIGRATIONS);
    const ref = files.find((f) => f.startsWith('0023'));
    sql0023 = await fs.readFile(path.join(MIGRATIONS, ref), 'utf8');
  } catch {
    // Skipped: inside the Docker image there is no supabase/migrations to read.
    // package.json points npm test at the host checkout for the real assertion.
    return;
  }

  for (const category of PLACE_CATEGORIES) {
    assert.match(sql0001, new RegExp(`'${category}'`), `place_category "${category}" not in 0001`);
  }
  for (const mood of MOOD_TAGS) {
    assert.match(sql0001, new RegExp(`'${mood}'`), `mood_tag "${mood}" not in 0001`);
  }
  assert.match(sql0023, /create unique index if not exists places_external_ref_key/);
  assert.match(sql0023, /on public\.places \(external_ref\)/);
  assert.match(sql0023, /where external_ref is not null/);
  assert.match(sql0023, /\[\^a-zA-Z0-9\]\+/);

  const liveCategories = (sql0001.match(/create type place_category as enum \(([\s\S]*?)\);/) ??
    [])[1];
  const liveMoods = (sql0001.match(/create type mood_tag as enum \(([\s\S]*?)\);/) ?? [])[1];
  const quoted = (text) => [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(quoted(liveCategories).sort(), [...PLACE_CATEGORIES].sort());
  assert.deepEqual(quoted(liveMoods).sort(), [...MOOD_TAGS].sort());
});

test('the validator rejects every failure mode we care about', () => {
  const cases = [
    {
      name: 'invalid mood_tag',
      patch: { venues: [{ name: 'Bad Mood', slug: 'bad', moods: ['hippie'], category: 'cafe' }] },
      expect: /not in mood_tag|must be a non-empty array/,
    },
    {
      name: 'invalid category',
      patch: {
        venues: [{ name: 'Bad Cat', slug: 'bad', moods: ['chill'], category: 'nightlife' }],
      },
      expect: /not a place_category enum value/,
    },
    {
      name: 'empty moods array',
      patch: { venues: [{ name: 'No Moods', slug: 'bad', moods: [], category: 'cafe' }] },
      expect: /must be a non-empty array of mood_tag values/,
    },
    {
      name: 'duplicate external_ref',
      patch: {
        venues: [
          { name: 'Twin', slug: 'a', moods: ['chill'], category: 'cafe' },
          { name: 'Twin', slug: 'b', moods: ['chill'], category: 'cafe' },
        ],
      },
      expect: /duplicate "test-city-twin"/,
    },
    {
      name: 'hand-written external_ref that is not the 0023 slug',
      patch: {
        venues: [
          {
            name: 'Drift',
            slug: 'drift',
            moods: ['chill'],
            category: 'cafe',
            externalRef: 'test-city-drift-2',
          },
        ],
      },
      expect: /does not match the 0023 slug formula/,
    },
    {
      name: 'per-venue city differs from the dataset city',
      patch: {
        venues: [
          { name: 'Elsewhere', slug: 'e', moods: ['chill'], category: 'cafe', city: 'Mumbai' },
        ],
      },
      expect: /differs from the dataset city/,
    },
    {
      name: 'undefined key (typo protection)',
      patch: {
        venues: [{ name: 'Typo', slug: 't', moods: ['chill'], category: 'cafe', price_Level: 2 }],
      },
      expect: /unknown key "price_Level"/,
    },
    {
      name: 'price_level outside the check constraint',
      patch: {
        venues: [{ name: 'Rich', slug: 'r', moods: ['chill'], category: 'cafe', priceLevel: 9 }],
      },
      expect: /priceLevel: must be an integer 1\.\.4/,
    },
    {
      name: 'lat without lng',
      patch: {
        venues: [{ name: 'Half Geo', slug: 'g', moods: ['chill'], category: 'cafe', lat: 18.5 }],
      },
      expect: /lat and lng must be provided together/,
    },
    {
      name: 'path traversal in an image filename',
      patch: {
        venues: [
          {
            name: 'Traversal',
            slug: 'tr',
            moods: ['chill'],
            category: 'cafe',
            images: { cover: '../secret.jpg' },
          },
        ],
      },
      expect: /must be a bare filename/,
    },
    {
      name: 'unsupported image extension',
      patch: {
        venues: [
          {
            name: 'Anim',
            slug: 'an',
            moods: ['chill'],
            category: 'cafe',
            images: { cover: 'x.gif' },
          },
        ],
      },
      expect: /must be a bare filename/,
    },
    {
      name: 'venue without a slug',
      patch: { venues: [{ name: 'No Slug', moods: ['chill'], category: 'cafe' }] },
      expect: /slug: required/,
    },
    {
      name: 'uppercase slug',
      patch: { venues: [{ name: 'SHOUT', slug: 'SHOUT', moods: ['chill'], category: 'cafe' }] },
      expect: /must match/,
    },
    {
      name: 'missing venue name',
      patch: { venues: [{ slug: 'x', moods: ['chill'], category: 'cafe' }] },
      expect: /name: required string is missing/,
    },
  ];

  for (const testCase of cases) {
    const dataset = {
      schemaVersion: 1,
      city: 'Test City',
      venues: testCase.patch.venues,
    };
    const { ok, errors } = validateDataset(dataset, { datasetPath: 'synthetic' });
    assert.equal(ok, false, `${testCase.name}: expected rejection, got a pass`);
    assert.match(errors.join('\n'), testCase.expect, `${testCase.name}: unexpected message `);
  }
});
