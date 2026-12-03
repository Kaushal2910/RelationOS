#!/usr/bin/env node
/**
 * tools/venue-loader/src/cli.mjs — the container entrypoint.
 *
 * docker compose --profile tools run --rm venue-loader --city=pune --target=local --dry-run
 *
 * Exit codes, stable so CI can tell a refused run from a broken one:
 * 0 success · 1 a guard or validation refused the run · 2 upload / database failure
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { HELP, ConfigError, resolveConfig } from './config.mjs';
import { ValidationFailure, run } from './loader.mjs';
import { ImageError } from './images.mjs';
import { UploadError } from './storage.mjs';
import { DatabaseError } from './db.mjs';

const log = (line) => process.stdout.write(String(line) + '\n');
const err = (line) => process.stderr.write(String(line) + '\n');

function describe(error) {
  if (!error) return String(error);
  return error.stack ? error.stack : String(error);
}

/** One line of the dry-run report: what a real run would do with untagged rows. */
function adoptModeLabel(mode) {
  return mode === 'off' ? 'left alone (--adopt-untagged=off)' : 'adopted by (city, name)';
}

function summarise(result) {
  log('');
  const d = result.dataset;
  if (result.mode === 'dry-run') {
    log(`DRY RUN · target=${result.target} · ${d.city} (${d.cityKey}) · ${d.venues} venues`);
    log(`  validation ${result.validation.errors} errors, ${result.validation.warnings} warnings`);
    log(
      `  images ${result.images.rendered}/${result.images.planned} renditions rendered` +
        (result.images.skippedOptional
          ? `, ${result.images.skippedOptional} optional files absent`
          : ''),
    );
    if (result.images.bytes) {
      log(
        `  output ${(result.images.bytes / 1024 / 1024).toFixed(2)} MB of WebP, ` +
          `widest full ${result.images.widestFull}px / widest thumb ${result.images.widestThumb}px`,
      );
    }
    log(`  database ${result.database.writes} UPSERT statements planned, none executed`);
    log(`  conflict target ${result.database.conflictTarget}`);
    log(` untagged rows ${adoptModeLabel(result.database.adoptMode)}`);
    log(
      `  nothing was uploaded and no row was written (${(result.durationMs / 1000).toFixed(1)}s)`,
    );
    return;
  }
  log(`WRITE · target=${result.target} · ${d.city} (${d.cityKey})`);
  if (result.bucket) {
    log(`  bucket ${result.bucket.name} @ ${result.bucket.endpoint} (${result.bucket.state})`);
  }
  log(
    `  images ${result.images.uploaded} objects, ${(result.images.bytes / 1024 / 1024).toFixed(2)} MB`,
  );
  // Adopted rows keep their id, which is what wishlists point at, so the split
  // between "updated a row" and "stamped a seeded row" is reported separately.
  const adoptedNote = result.database.adopted ? ` (${result.database.adopted} adopted)` : '';
  log(
    `  places ${result.database.inserted} inserted, ${result.database.updated} updated${adoptedNote}` +
      ` · place_images ${result.database.galleryRows} rows over ${result.database.reconciled} venues`,
  );
  log(`  finished in ${(result.durationMs / 1000).toFixed(1)}s`);
}

async function main() {
  let config;
  try {
    config = resolveConfig(process.argv.slice(2), process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      err(`[guard] ${error.code}: ${error.message}`);
      if (error.hint) err(` ${error.hint}`);
      return 1;
    }
    throw error;
  }
  if (config.help) {
    log(HELP);
    return 0;
  }
  if (config.version) {
    // createRequire instead of `import … with { type: 'json' }`: the repo's root
    // ESLint config parses at ECMA2022, which does not know import attributes.
    const require = createRequire(import.meta.url);
    const pkg = require('../package.json');
    log(`venue-loader ${pkg.version}`);
    return 0;
  }

  log(
    'venue-loader · target=' +
      config.target +
      (config.dryRun ? ' · dry-run' : '') +
      (config.skipImages ? ' · skip-images' : '') +
      (config.skipDb ? ' · skip-db' : '') +
      ` · ${path.basename(config.datasetPath)}`,
  );

  let result;
  try {
    result = await run(config, { log });
  } catch (error) {
    if (error instanceof ValidationFailure) {
      err('');
      err(`[validation] ${error.message}`);
      for (const line of error.errors.slice(0, 25)) err(`  - ${line}`);
      if (error.errors.length > 25) err(`  … ${error.errors.length - 25} more`);
      err('  nothing was uploaded and no row was written.');
      return 1;
    }
    if (error instanceof ImageError) {
      err(`[image] ${error.reason}: ${error.message}`);
      return 1;
    }
    if (error instanceof UploadError) {
      err(`[upload] ${error.code}: ${error.message}`);
      return 2;
    }
    if (error instanceof DatabaseError) {
      err(`[database] ${error.code}: ${error.message}`);
      return 2;
    }
    err(`[error] ${describe(error)}`);
    return 2;
  }

  summarise(result);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    err(`[fatal] ${describe(error)}`);
    process.exit(2);
  },
);
