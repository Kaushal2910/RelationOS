#!/usr/bin/env node
/**
 * scripts/db-reset.mjs — recreate the local database from migrations + seed.
 *
 * The Supabase postgres image bakes the roles, extensions and system schemas
 * (auth, storage, _realtime, supabase_functions) into the data volume on first
 * init, so a truthful reset means a fresh volume rather than a partial DROP:
 *
 *   1. `docker compose down -v` (containers + volumes gone)
 *   2. `docker compose up -d --wait` (init scripts run, services rebuild their schemas)
 *   3. apply supabase/migrations/*.sql in filename order
 *   4. apply the seed files declared in supabase/config.toml ([db.seed] sql_paths)
 *   5. record the versions in supabase_migrations.schema_migrations
 *
 * Why not `supabase db reset`? The CLI owns the containers it starts: seeing no db
 * container it created, it recreates `supabase_db_relationos` on its own network and
 * the compose services lose the `supabase_db_relationos` DNS alias. This script
 * drives the compose stack and talks to it over psql instead.
 *
 * Usage: npm run db:reset
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const SUPABASE_DIR = path.join(PROJECT_ROOT, 'supabase');
const MIGRATIONS_DIR = path.join(SUPABASE_DIR, 'migrations');

function run(args, input) {
  const result = spawnSync('docker', args, {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (result.error) {
    fail(`Could not run docker (${result.error.message}). Is Docker Desktop running?`);
  }
  return result;
}

function fail(message) {
  process.stderr.write(`[db-reset] ${message}\n`);
  process.exit(1);
}

/**
 * The image demotes `postgres` to a plain role and keeps `supabase_admin` as the
 * superuser. Migrations run as postgres, the owner the app and the CLI expect.
 */
function psql(sql, label, role = 'postgres') {
  const result = run(
    ['compose', 'exec', '-T', 'db', 'psql', '-U', role, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    sql,
  );
  if (result.status !== 0) {
    const detail = `${result.stderr || ''}${result.stdout || ''}`.trim();
    fail(`${label} failed:\n${detail}`);
  }
}

/** [db.seed] sql_paths from supabase/config.toml, in declaration order. */
function readSeedPaths() {
  const config = fs.readFileSync(path.join(SUPABASE_DIR, 'config.toml'), 'utf8');
  const seedSection = config.split(/^\[db\.seed\]$/m)[1] ?? '';
  const block = seedSection.split(/^\[/m)[0];
  const match = block.match(/sql_paths\s*=\s*\[([^\]]*)\]/);
  if (!match) return [];
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

const migrations = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((file) => file.endsWith('.sql'))
  .sort();
if (migrations.length === 0) fail('No migrations found in supabase/migrations.');

// --keep-stack skips the volume recreation and only re-applies migrations + seed to
// the stack that is already running (handy after an interrupted reset).
if (!process.argv.includes('--keep-stack')) {
  process.stdout.write('[db-reset] recreating the stack and its volumes\n');
  const down = run(['compose', 'down', '--volumes', '--remove-orphans']);
  if (down.status !== 0) fail(`docker compose down failed:\n${(down.stderr || '').trim()}`);

  const up = run(['compose', 'up', '-d', '--wait']);
  if (up.status !== 0) fail(`docker compose up failed:\n${(up.stderr || '').trim()}`);
}

psql(
  [
    'create schema if not exists supabase_migrations;',
    'create table if not exists supabase_migrations.schema_migrations (',
    '  version text primary key,',
    '  statements text[],',
    '  name text',
    ');',
    'alter table supabase_migrations.schema_migrations owner to postgres;',
    'grant usage, create on schema supabase_migrations to postgres;',
    '',
  ].join('\n'),
  'migration bookkeeping',
  'supabase_admin',
);

for (const name of migrations) {
  const version = name.split('_')[0];
  process.stdout.write(`[db-reset] applying ${name}\n`);
  psql(fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'), name);
  psql(
    `insert into supabase_migrations.schema_migrations (version, name) values ('${version}', '${name.replace(/'/g, "''")}') on conflict (version) do nothing;`,
    `${name} bookkeeping`,
  );
}

for (const relative of readSeedPaths()) {
  const file = path.resolve(SUPABASE_DIR, relative);
  if (!fs.existsSync(file)) fail(`Seed file not found: ${relative}`);
  process.stdout.write(`[db-reset] seeding ${relative}\n`);
  psql(fs.readFileSync(file, 'utf8'), relative);
}

// PostgREST caches the schema; DDL applied over psql does not reload it, so RPCs
// created by the migrations would 404 until something triggers a reload.
process.stdout.write('[db-reset] reloading the PostgREST schema cache\n');
psql("notify pgrst, 'reload schema';", 'schema cache reload', 'supabase_admin');

process.stdout.write(
  `[db-reset] done — ${migrations.length} migrations applied to postgresql://postgres:postgres@127.0.0.1:54322/postgres\n`,
);
