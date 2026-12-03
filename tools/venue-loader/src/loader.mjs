/**
 * tools/venue-loader/src/loader.mjs
 *
 * Orchestration, in the only order that is safe:
 *
 * 1. read + validate the dataset (schema, enums, duplicate external_refs)
 * 2. pre-flight every declared source photo
 * 3. plan object keys and UPSERT statements
 * 4. --dry-run → render the WebPs, print the plan, write nothing
 * 5. real run → bucket (Head/Create), then per venue: optimise + upload objects,
 * then one idempotent transaction for places + place_images
 *
 * Steps 1–3 are total: one bad venue fails the whole city before a single byte
 * is uploaded, so the bucket and the catalogue never hold half a city.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { EXTERNAL_REF_CONFLICT_TARGET } from './enums.mjs';
import { validateDataset } from './schema.mjs';
import { optimiseVenue, preflightImages } from './images.mjs';
import { createS3Client, ensureBucket, putWebp } from './storage.mjs';
import {
  assertSchema,
  buildAdoptPlacesSql,
  buildUpsertPlacesSql,
  createPool,
  upsertVenue,
} from './db.mjs';

export class ValidationFailure extends Error {
  constructor(kind, errors, warnings = []) {
    const head =
      kind === 'schema'
        ? 'dataset failed validation'
        : kind === 'images'
          ? 'image pre-flight failed'
          : 'run refused';
    super(
      `${head} — ${errors.length} problem(s) found, first ${Math.min(errors.length, 25)} listed:`,
    );
    this.name = 'ValidationFailure';
    this.kind = kind;
    this.errors = errors;
    this.warnings = warnings;
  }
}

/** Parse the city file. Structural problems belong to the validator, not here. */
export async function loadDatasetFile(file) {
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    throw new ValidationFailure('schema', [`${file}: ${err.message}`]);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new ValidationFailure('schema', [`${file}: invalid JSON — ${err.message}`]);
  }
  const result = validateDataset(raw, { datasetPath: path.basename(file) });
  if (!result.ok) throw new ValidationFailure('schema', result.errors, result.warnings);
  return result;
}

/** What one venue will write: relative object keys + the row values. */
function planVenueRow(venue) {
  const keys = {
    cover: venue.images.cover?.key ?? null,
    thumb: venue.images.thumb?.key ?? null,
    gallery: venue.images.gallery.map((g) => ({ key: g.key, position: g.position })),
  };
  return {
    externalRef: venue.externalRef,
    objectKeys: [keys.cover, keys.thumb, ...keys.gallery.map((g) => g.key)].filter(Boolean),
    row: {
      name: venue.name,
      category: venue.category,
      city: venue.city,
      area: venue.area,
      moods: venue.moods,
      tags: venue.tags,
      source: venue.source,
      is_active: venue.isActive,
      cover_url: keys.cover,
    },
    keys,
  };
}

const formatBytes = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`;

/**
 * @param {object} config from resolveConfig()
 * @param {{log?: (line: string) => void}} [io]
 */
export async function run(config, io = {}) {
  const log = io.log ?? (() => {});
  const step = (label, detail) => log(`· ${label}${detail ? ` — ${detail}` : ''}`);
  const started = Date.now();

  // ── 1. validate ───────────────────────────────────────────────────────────
  const { dataset, warnings } = await loadDatasetFile(config.datasetPath);
  if (warnings.length) for (const warning of warnings) log(`  ! ${warning}`);
  step(
    'dataset',
    `${dataset.city} → city key "${dataset.cityKey}" · ${dataset.counts.venues} venues · ` +
      `${dataset.counts.imageObjects} objects planned`,
  );

  // ── 2. image pre-flight ───────────────────────────────────────────────────
  const imagesWanted = !config.skipImages && Boolean(config.imagesDir);
  let preflight = { ok: true, missing: [], optional: [] };
  if (imagesWanted) {
    preflight = await preflightImages(dataset, config.imagesDir);
    for (const problem of preflight.optional) {
      log(`  ~ ${problem.venue}: ${path.basename(problem.source)} ${problem.reason} — optional`);
    }
    if (!preflight.ok) {
      throw new ValidationFailure(
        'images',
        preflight.missing.map((p) => `${p.venue} → ${p.key}: ${p.reason} — ${p.detail}`),
      );
    }
    step('images', `all ${dataset.counts.imageObjects} declared sources decode and are ≥100px`);
  } else {
    step(
      'images',
      config.skipImages ? 'skipped (--skip-images)' : 'skipped (--dry-run without --images-dir)',
    );
  }

  const plan = dataset.venues.map(planVenueRow);
  step('sql', `${plan.length} × places UPSERT · ${EXTERNAL_REF_CONFLICT_TARGET}`);

  // ── 3/4. dry run ──────────────────────────────────────────────────────────
  if (config.dryRun) {
    let rendered = 0;
    let bytes = 0;
    const sizes = { full: { max: 0 }, thumb: { max: 0 } };
    if (imagesWanted) {
      step('dry-run', 'rendering every rendition (nothing is uploaded)');
      for (const venue of dataset.venues) {
        const { assets, problems } = await optimiseVenue({ venue, imagesDir: config.imagesDir });
        if (problems.length) {
          throw new ValidationFailure(
            'images',
            problems.map((p) => `${p.venue} → ${p.key}: ${p.reason} — ${p.detail}`),
          );
        }
        for (const asset of assets) {
          rendered += 1;
          bytes += asset.bytes;
          const bucket = asset.role === 'thumb' ? sizes.thumb : sizes.full;
          bucket.max = Math.max(bucket.max, asset.width);
        }
      }
    }
    return {
      mode: 'dry-run',
      target: config.target,
      durationMs: Date.now() - started,
      dataset: {
        file: config.datasetPath,
        city: dataset.city,
        cityKey: dataset.cityKey,
        venues: dataset.counts.venues,
      },
      validation: { errors: 0, warnings: warnings.length },
      images: {
        planned: dataset.counts.imageObjects,
        rendered,
        bytes,
        widestFull: sizes.full.max,
        widestThumb: sizes.thumb.max,
        skippedOptional: preflight.optional.length,
      },
      database: {
        writes: config.skipDb ? 0 : plan.length,
        conflictTarget: EXTERNAL_REF_CONFLICT_TARGET,
        statement: buildUpsertPlacesSql().sql,
        // The dry run cannot know how many rows are untagged without a connection,
        // so it reports the rule a real run will apply.
        adoptMode: config.adoptUntagged,
        adoptStatement: buildAdoptPlacesSql().sql,
      },
      sample: plan.slice(0, 3).map((p) => ({ externalRef: p.externalRef, ...p.row })),
      written: false,
    };
  }

  // ── 5. real run ───────────────────────────────────────────────────────────
  const result = {
    mode: 'write',
    target: config.target,
    durationMs: 0,
    dataset: {
      file: config.datasetPath,
      city: dataset.city,
      cityKey: dataset.cityKey,
      venues: dataset.counts.venues,
    },
    bucket: null,
    images: { uploaded: 0, bytes: 0, skippedOptional: preflight.optional.length },
    database: { inserted: 0, updated: 0, adopted: 0, ambiguous: [], galleryRows: 0, reconciled: 0 },
    venues: [],
    written: true,
  };

  let s3 = null;
  if (imagesWanted && dataset.counts.imageObjects > 0) {
    s3 = createS3Client({
      endpoint: config.endpoint,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      forcePathStyle: config.forcePathStyle,
    });
    // Only the local stack may auto-create; staging/prod buckets are provisioned
    // out of band, and a typo in R2_BUCKET must not mint a new one.
    const state = await ensureBucket(s3, config.bucket, { create: config.target === 'local' });
    result.bucket = { name: config.bucket, endpoint: config.endpoint, state };
    step('bucket', `${config.bucket} @ ${config.endpoint} — ${state}`);
  }

  let pool = null;
  if (!config.skipDb) {
    pool = createPool({ url: config.dbUrl });
    const client = await pool.connect();
    try {
      await assertSchema(client);
    } finally {
      client.release();
    }
    step('database', 'connected; tables, partial index and enum labels all match');
  } else {
    step('database', 'skipped (--skip-db)');
  }

  try {
    for (const item of plan) {
      const venue = dataset.venues.find((v) => v.externalRef === item.externalRef);
      let coverKey = null;
      let uploaded = 0;
      if (s3) {
        const { assets, problems } = await optimiseVenue({
          venue,
          imagesDir: config.imagesDir,
          put: async (key, buffer) => {
            await putWebp(s3, { bucket: config.bucket, key, body: buffer });
            return { key };
          },
        });
        if (problems.length) {
          throw new ValidationFailure(
            'images',
            problems.map((p) => `${p.venue} → ${p.key}: ${p.reason} — ${p.detail}`),
          );
        }
        for (const asset of assets) {
          uploaded += 1;
          result.images.bytes += asset.bytes;
          if (asset.role === 'cover') coverKey = asset.key;
        }
      }
      result.images.uploaded += uploaded;

      if (!pool) {
        result.venues.push({ externalRef: item.externalRef, objects: uploaded });
        continue;
      }
      // Reconcile place_images only when this run really published the venue's
      // objects; a --skip-images run must not empty an existing gallery.
      const reconcile = s3 !== null && item.keys.cover !== null;
      const galleryKeys = reconcile
        ? item.keys.gallery
        : await existingGalleryKeys(pool, item.externalRef);
      const outcome = await upsertVenue(pool, venue, {
        coverKey: reconcile ? coverKey : null,
        galleryKeys,
        reconcile,
        adoptUntagged: config.adoptUntagged !== 'off',
      });
      let action = 'updated';
      if (outcome.adopted) action = 'adopted';
      else if (outcome.inserted) action = 'inserted';
      if (outcome.inserted) result.database.inserted += 1;
      else result.database.updated += 1;
      if (outcome.adopted) result.database.adopted += 1;
      if (outcome.ambiguous)
        result.database.ambiguous.push({
          externalRef: item.externalRef,
          matches: outcome.ambiguous,
        });
      result.database.galleryRows += reconcile ? galleryKeys.length : 0;
      result.database.reconciled += reconcile ? 1 : 0;
      result.venues.push({
        externalRef: item.externalRef,
        id: outcome.id,
        action,
        objects: uploaded,
        galleryRows: galleryKeys.length,
      });
    }
  } finally {
    if (pool) await pool.end();
    if (s3) s3.destroy?.();
  }

  result.durationMs = Date.now() - started;
  const adoptedNote = result.database.adopted ? ` / ${result.database.adopted} adopted` : '';
  for (const clash of result.database.ambiguous) {
    log(
      ` ! ${clash.externalRef}: ${clash.matches} rows already match (city, name) with no ` +
        `external_ref — the loader inserted its own row rather than guess. Dedupe the ` +
        `catalogue, then re-run.`,
    );
  }
  step(
    'done',
    `${result.database.inserted} inserted / ${result.database.updated} updated${adoptedNote} · ` +
      `${result.images.uploaded} objects · ${(result.images.bytes / 1024 / 1024).toFixed(2)} MB · ` +
      `${(result.durationMs / 1000).toFixed(1)}s`,
  );
  return result;
}

/** Children of a venue currently in the catalogue (used when not reconciling). */
async function existingGalleryKeys(pool, externalRef) {
  const res = await pool.query(
    `select i.url, i.position
       from public.place_images i
       join public.places p on p.id = i.place_id
      where p.external_ref = $1
      order by i.position`,
    [externalRef],
  );
  return res.rows.map((row) => ({ key: row.url, position: row.position }));
}

export { formatBytes };
