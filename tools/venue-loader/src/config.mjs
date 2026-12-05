/**
 * tools/venue-loader/src/config.mjs
 *
 * Argument parsing plus the two safety rails this loader exists to enforce:
 *
 *  1. `--target` has no default. One CLI talks to local, staging and prod, so a
 * forgotten flag must never mean "write to prod".
 *  2. Target and endpoint have to agree. `--target=prod` pointed at 127.0.0.1 is
 * a misconfiguration; `--target=local` pointed at a live project is the
 * accident. Both are refused before any I/O, by checkTargetSafety().
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOL_ROOT = fileURLToPath(new URL('..', import.meta.url));

export const TARGETS = Object.freeze(['local', 'staging', 'prod']);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0']);

const SWITCH_FLAGS = ['confirm-prod', 'dry-run', 'skip-images', 'skip-db', 'help', 'version'];
const KNOWN_FLAGS = ['city', 'dataset', 'images-dir', 'target', 'adopt-untagged', ...SWITCH_FLAGS];

/**
 * How the loader treats a catalogue row that carries no external_ref yet (rows imported
 * by supabase/seed/seed_all_places.sql before 0023 existed).
 * unique = stamp the ref on the single matching (city, name) row instead of inserting a
 * twin; off = pure UPSERT-on-external-ref, which duplicates a seeded catalogue.
 */
export const ADOPT_MODES = ['unique', 'off'];

export class ConfigError extends Error {
  constructor(code, message, hint) {
    super(message);
    this.name = 'ConfigError';
    this.code = code;
    this.hint = hint ?? null;
  }
}

export const HELP = `venue-loader — multi-city venue + image ingestion

Usage
  venue-loader --city=<slug> --target=local|staging|prod [options]
  venue-loader --dataset=<path.json> --images-dir=<path> --target=local [options]

Required
  --target=<local|staging|prod> no default; picks the URL safety rules
  one of
  --city=<slug> loads <tool>/datasets/<slug>.json
  --dataset=<path> explicit dataset file

Optional
  --images-dir=<path> source photography; may be omitted with --dry-run
  --dry-run validate schema, enums, duplicate external_refs and the WebP
  pipeline; writes nothing to S3/R2 or Postgres
  --skip-images do not process or upload images
  --skip-db do not write to Postgres
  --adopt-untagged=<unique|off> unique (default): when exactly one existing row
  matches (city, name) but carries no external_ref, stamp the derived ref on
  that row instead of inserting a duplicate; off keeps a pure UPSERT-on-external_ref
  --confirm-prod mandatory alongside --target=prod
  --help, --version

Environment
  R2_ENDPOINT, R2_BUCKET, R2_REGION, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
  R2_FORCE_PATH_STYLE (default true — required by RustFS/SeaweedFS, also fine for R2)
  SUPABASE_DB_URL (or DATABASE_URL) — direct Postgres connection string

Exit codes
  0 ok · 1 validation or guard rejected the run · 2 upload/database failure

Examples
  venue-loader --city=pune --target=local --dry-run
  R2_ENDPOINT=http://127.0.0.1:9000 R2_BUCKET=relationos-places \
  SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
  venue-loader --city=pune --images-dir=../../data_feeding/assests --target=local`;

function parseArg(token, values, errors) {
  if (!token.startsWith('-')) {
    errors.push(`unexpected positional argument "${token}"`);
    return;
  }
  const body = token.replace(/^--?/, '');
  const eq = body.indexOf('=');
  const name = eq === -1 ? body : body.slice(0, eq);
  const value = eq === -1 ? null : body.slice(eq + 1);

  if (!KNOWN_FLAGS.includes(name)) {
    errors.push(`unknown flag --${name}${value === null ? '' : `=${value}`}`);
    return;
  }
  if (SWITCH_FLAGS.includes(name)) {
    if (value !== null) {
      errors.push(`--${name} is a switch and takes no value`);
      return;
    }
    values[name] = true;
    return;
  }
  if (value === null || value.trim() === '') {
    errors.push(`--${name} requires a value`);
    return;
  }
  values[name] = value;
}

/** Hosts that mean "this machine": loopback, *.localhost, docker service names. */
export function isLocalHost(host) {
  const h = String(host)
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (LOOPBACK_HOSTS.has(h) || LOOPBACK_HOSTS.has(`[${h}]`)) return true;
  if (h.startsWith('127.')) return true;
  if (h === 'host.docker.internal' || h === 'gateway.docker.internal') return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  // Compose service names are single labels and cannot resolve on the public internet.
  if (!h.includes('.') && /^[a-z][a-z0-9-]*$/.test(h)) return true;
  return false;
}

function isPrivateAddress(host) {
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  return false;
}

/**
 * The URL rule table.
 *
 * local loopback or a container service name — nothing else
 * staging  a real host, any scheme (self-hosted staging is often plain http)
 * prod a real host, https only
 *
 * @param {'local'|'staging'|'prod'} target
 * @param {string} rawUrl
 * @param {string} label environment variable / flag the value came from
 */
export function checkUrl(target, rawUrl, label) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConfigError('url_malformed', `${label} is not a valid URL: ${rawUrl}`);
  }
  const host = url.hostname.toLowerCase();
  const local = isLocalHost(url.hostname);

  if (target === 'local') {
    if (!local) {
      throw new ConfigError(
        'local_target_remote_url',
        `--target=local refuses ${label} "${rawUrl}": host "${host}" is neither loopback nor a ` +
          'container service name. A real run against a hosted project needs --target=staging ' +
          'or --target=prod.',
      );
    }
    return;
  }
  if (local) {
    throw new ConfigError(
      'remote_target_localhost_url',
      `--target=${target} refuses ${label} "${rawUrl}": localhost endpoints belong to ` +
        '--target=local.',
    );
  }
  if (isPrivateAddress(host)) {
    throw new ConfigError(
      'remote_target_private_url',
      `--target=${target} refuses ${label} "${rawUrl}": private-range host "${host}".`,
    );
  }
  if (target === 'prod' && url.protocol !== 'https:') {
    throw new ConfigError(
      'prod_insecure_endpoint',
      `--target=prod requires ${label} over https, got "${url.protocol}//${host}".`,
    );
  }
}

/**
 * Guard rail, exposed on its own so it can be tested without a dataset on disk.
 * Order matters for the message a user sees:
 * 1. --target present and known → target_missing / target_unknown
 * 2. prod needs --confirm-prod → prod_confirmation_required
 * 3. every configured URL matches → local_target_remote_url, …
 *
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @returns {{target: string, confirmProd: boolean, dryRun: boolean, values: Record<string, string | boolean>}}
 */
export function checkTargetSafety(argv = [], env = {}) {
  const values = {};
  const errors = [];
  for (const token of argv) {
    if (token !== '--') parseArg(token, values, errors);
  }
  if (errors.length) {
    throw new ConfigError('usage', errors.join('\n  '), 'run with --help');
  }

  const target = values.target;
  if (!target) {
    throw new ConfigError(
      'target_missing',
      '--target is required and has no default (local | staging | prod).',
      'local writes only to your docker-compose stack; prod additionally needs --confirm-prod',
    );
  }
  if (!TARGETS.includes(target)) {
    throw new ConfigError(
      'target_unknown',
      `--target=${target} is not one of ${TARGETS.join(' | ')}`,
    );
  }
  const confirmProd = values['confirm-prod'] === true;
  if (target === 'prod' && !confirmProd) {
    throw new ConfigError(
      'prod_confirmation_required',
      '--target=prod writes to the live catalogue and requires --confirm-prod as well.',
      're-run with --confirm-prod once you are sure this is the production project',
    );
  }

  const endpoint = env.R2_ENDPOINT ?? null;
  const dbUrl = env.SUPABASE_DB_URL ?? env.DATABASE_URL ?? null;
  if (endpoint) checkUrl(target, endpoint, 'R2_ENDPOINT');
  if (dbUrl && !values['skip-db']) checkUrl(target, dbUrl, 'SUPABASE_DB_URL');
  if (target === 'prod' && values['skip-db']) {
    throw new ConfigError(
      'prod_partial_run',
      '--target=prod with --skip-db would publish objects with no catalogue rows.',
    );
  }

  return { target, confirmProd, dryRun: values['dry-run'] === true, values };
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 */
export function resolveConfig(argv = [], env = {}) {
  const bare = argv.filter((t) => t !== '--');
  if (bare.length === 0 || bare.includes('--help') || bare.includes('-h')) {
    return { help: true };
  }
  if (bare.includes('--version')) {
    return { version: true };
  }

  const { target, confirmProd, dryRun, values } = checkTargetSafety(argv, env);

  let datasetPath;
  if (values.dataset) {
    datasetPath = path.resolve(values.dataset);
  } else if (values.city) {
    const slug = String(values.city).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
      throw new ConfigError('city_invalid', `--city=${values.city} must be a lowercase slug`);
    }
    datasetPath = path.join(TOOL_ROOT, 'datasets', `${slug}.json`);
  } else {
    throw new ConfigError(
      'dataset_missing',
      'nothing to load: pass --city=<slug> or --dataset=<path.json>',
      'e.g. --city=pune resolves tools/venue-loader/datasets/pune.json',
    );
  }

  let imagesDir = values['images-dir'] ? path.resolve(String(values['images-dir'])) : null;
  if (!imagesDir && !dryRun && values['skip-images'] !== true) {
    throw new ConfigError(
      'images_dir_missing',
      'a real run needs --images-dir=<path>, or pass --dry-run / --skip-images.',
      'the Pune photography sits in data_feeding/assests: --images-dir=../../data_feeding/assests',
    );
  }

  const config = {
    target,
    confirmProd,
    dryRun,
    datasetPath,
    imagesDir,
    skipImages: imagesDir === null,
    skipDb: values['skip-db'] === true,
    adoptUntagged: values['adopt-untagged'] ?? 'unique',
    endpoint: env.R2_ENDPOINT ?? null,
    bucket: env.R2_BUCKET ?? null,
    region: env.R2_REGION ?? 'us-east-1',
    accessKeyId: env.R2_ACCESS_KEY_ID ?? null,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? null,
    forcePathStyle: (env.R2_FORCE_PATH_STYLE ?? 'true').toLowerCase() !== 'false',
    dbUrl: env.SUPABASE_DB_URL ?? env.DATABASE_URL ?? null,
  };

  if (!ADOPT_MODES.includes(config.adoptUntagged)) {
    throw new ConfigError(
      'adopt_untagged_invalid',
      `--adopt-untagged=${config.adoptUntagged} must be one of ${ADOPT_MODES.join(' | ')}.`,
      'unique adopts a single seeded row instead of inserting a duplicate; off never probes',
    );
  }

  if (!config.dryRun && !config.skipImages && !config.endpoint) {
    throw new ConfigError(
      'upload_target_missing',
      `--target=${target} uploads objects but R2_ENDPOINT is unset.`,
      'start the stack (docker compose up -d s3) or set R2_ENDPOINT to your bucket endpoint',
    );
  }
  return config;
}
