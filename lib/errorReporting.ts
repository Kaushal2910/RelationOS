/**
 * Remote error reporting — free, self-hosted on the app's own Supabase project.
 *
 * Replaces the removed (paid) Sentry integration (STATUS.md §3f). The structured
 * logger (lib/logger.ts) forwards redacted error entries here; this module batches
 * them and inserts into the `error_logs` table (migration 0021) as the current
 * user. RLS lets the user write only their own rows; reads happen in the Supabase
 * Dashboard SQL editor.
 *
 * Design:
 *   • BATCH + interval flush (10s, max 10 rows per insert) — a crash burst is 1-2
 *     inserts, never a write storm.
 *   • Fire-and-forget: reportRemoteError NEVER throws — reporting must never be
 *     able to take down the app it is monitoring.
 *   • Exponential backoff on failure (10s → 20s → … → 5min cap), resets on success.
 *   • Queue capped (100 rows) — a long offline stretch keeps the NEWEST errors
 *     and drops the OLDEST instead of growing memory unboundedly.
 *   • Disabled under jest (`NODE_ENV === 'test'`) — unit tests must not hit the
 *     network.
 *
 * NOTE: `error_logs` is not in the generated Database types until 0021 is pushed
 * and types are regenerated (`supabase gen types typescript --linked`), so the
 * builder is cast to exactly the shape this module uses. Drop the cast afterwards.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { supabase } from './supabase';
import type { Database, Json } from './database.types';

/** Structured, already-redacted entry produced by lib/logger.ts. */
export interface ErrorLogEntry {
  level: string;
  msg: string;
  ts: number;
  data?: Record<string, unknown>;
  error?: unknown;
  stack?: string;
}

interface ErrorLogRow {
  level: string;
  msg: string;
  data: Json;
  error: Json;
  stack: string | null;
  platform: string;
  app_version: string | null;
}

type ErrorLogInsert = Database['public']['Tables']['error_logs']['Insert'];

/**
 * Insert handle to `error_logs` — built LAZILY at flush time.
 *   1. The table is fully typed (`error_logs`, migration 0021) and the row
 *      payload below matches its columns — no `as any` escape hatch.
 *   2. logger → errorReporting → supabase → sessionStorage → logger is a
 *      circular import; dereferencing `supabase` at module top level could
 *      run before its export exists depending on boot order and crash the app.
 *      Called only from flush(), the binding is always ready.
 *
 * `user_id` is omitted on purpose: the 0021 trigger overwrites it with
 * auth.uid(), so a client can never forge the owner. The generated Insert type
 * still lists it as required (NOT NULL, no default), hence the single cast.
 */
function insertErrorLogs(rows: ErrorLogRow[]): PromiseLike<{ error: { message: string } | null }> {
  return supabase.from('error_logs').insert(rows as ErrorLogInsert[]);
}

const FLUSH_INTERVAL_MS = 10_000;
const MAX_BATCH = 10;
const MAX_QUEUE = 100;
const MAX_BACKOFF_MS = 5 * 60_000;

const disabled = process.env.NODE_ENV === 'test';

let queue: ErrorLogEntry[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let backoffMs = FLUSH_INTERVAL_MS;

function enqueue(entry: ErrorLogEntry): void {
  if (disabled) return;
  queue.push(entry);
  if (queue.length > MAX_QUEUE) {
    queue.splice(0, queue.length - MAX_QUEUE); // drop oldest, keep newest
  }
  if (timer == null) {
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, backoffMs);
  }
}

async function flush(): Promise<void> {
  if (disabled || queue.length === 0) return;

  const batch = queue.splice(0, MAX_BATCH);
  try {
    const rows: ErrorLogRow[] = batch.map((e) => ({
      level: e.level,
      msg: e.msg,
      // logger.ts only ever emits JSON-safe values (it stringifies + redacts).
      data: (e.data ?? null) as Json,
      error: (e.error ?? null) as Json,
      stack: e.stack ?? null,
      platform: Platform.OS,
      app_version: Constants.expoConfig?.version ?? null,
    }));
    const { error } = await insertErrorLogs(rows);
    if (error) throw error;
    backoffMs = FLUSH_INTERVAL_MS;
  } catch {
    // Backoff and put the batch back for a later attempt (capped).
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
    queue.unshift(...batch);
    if (queue.length > MAX_QUEUE) queue.splice(MAX_QUEUE);
  }

  if (queue.length > 0) {
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, backoffMs);
  }
}

/** Queue a redacted error entry for remote reporting. Never throws. */
export function reportRemoteError(entry: ErrorLogEntry): void {
  try {
    enqueue(entry);
  } catch {
    // Best-effort only — a failed report must never crash the app.
  }
}
