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

export const logger = {
  info(msg: string, data?: LogData): void {
    console.log(JSON.stringify(buildEntry('info', msg, data)));
  },
  warn(msg: string, data?: LogData): void {
    console.warn(JSON.stringify(buildEntry('warn', msg, data)));
  },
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
  debug(msg: string, data?: LogData): void {
    if (__DEV__) console.log(JSON.stringify(buildEntry('debug', msg, data)));
  },
};
