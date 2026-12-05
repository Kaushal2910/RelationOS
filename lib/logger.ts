/**
 * Structured JSON logger (Production Readiness §3).
 *
 * Replaces bare console.* calls with consistent JSON lines containing:
 *   level, msg, ts (epoch ms), and optional context/error.
 *
 * Sensitive fields (email, phone, token, password) are redacted from
 * error messages and context objects before serialization.
 *
 * Remote reporting: `error()` also forwards the same (already-redacted) entry to
 * lib/errorReporting.ts, which batches inserts into the `error_logs` Supabase
 * table (migration 0021) — a free in-stack replacement for the removed (paid)
 * Sentry integration. info/warn/debug stay console-only.
 *
 * Production log hygiene (PR 2.2): `info` and `debug` are development-only. A
 * release build keeps `console.warn` / `console.error` (plus remote reporting)
 * and drops the verbose lines — RN's console is a bridge call per line, and
 * debug chatter on a release device is pure cost with no reader. `__DEV__` is
 * read per call, not captured at module load, so a test (or an OTA update that
 * flips the flag) sees the current value.
 */

import { reportRemoteError, type ErrorLogEntry } from './errorReporting';

type LogData = Record<string, unknown> | undefined;

const SENSITIVE_KEYS = /email|phone|token|password|secret|key|auth/i;

function scrub(val: unknown): unknown {
  if (typeof val !== 'string') return val;
  return val.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]');
}

function redact(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = scrub(v);
    } else if (v instanceof Error) {
      out[k] = scrub(v.message);
    } else if (typeof v === 'object' && v !== null) {
      out[k] = redact(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function buildEntry(level: string, msg: string, data?: LogData, err?: unknown): ErrorLogEntry {
  const entry: ErrorLogEntry = { level, msg, ts: Date.now() };
  if (data) entry.data = redact(data);
  if (err instanceof Error) {
    entry.error = { message: scrub(err.message), name: err.name };
    // stack is safe to include — it's code paths, not user data
    if (err.stack) entry.stack = err.stack;
  } else if (err !== undefined) {
    entry.error = String(err);
  }
  return entry;
}

/**
 * Is this a development build?
 *
 * `__DEV__` is a Metro-injected global (true in dev, false in a release
 * bundle). It is undefined under plain Node — scripts/, Jest's node
 * environment, any non-Metro consumer — where defaulting to `true` preserves
 * the historical "everything logs" behaviour instead of silently muting the
 * logger.
 */
function isDevBuild(): boolean {
  return typeof __DEV__ === 'undefined' ? true : Boolean(__DEV__);
}

export const logger = {
  /** Development-only: too chatty for a release device. */
  info(msg: string, data?: LogData): void {
    if (!isDevBuild()) return;
    console.log(JSON.stringify(buildEntry('info', msg, data)));
  },
  /** Always emitted: warnings are what support asks for. */
  warn(msg: string, data?: LogData): void {
    console.warn(JSON.stringify(buildEntry('warn', msg, data)));
  },
  /** Always emitted, and the only level that reaches `error_logs`. */
  error(msg: string, err?: unknown, data?: LogData): void {
    const entry = buildEntry('error', msg, data, err);
    console.error(JSON.stringify(entry));
    try {
      // Fire-and-forget remote reporting — never blocks, never breaks the app.
      reportRemoteError(entry);
    } catch {
      // Reporting is best-effort; the console line above already fired.
    }
  },
  /** Development-only: trace detail. */
  debug(msg: string, data?: LogData): void {
    if (!isDevBuild()) return;
    console.log(JSON.stringify(buildEntry('debug', msg, data)));
  },
};
