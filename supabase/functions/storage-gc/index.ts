/**
 * storage-gc — hourly Storage garbage collector (migration 0025).
 *
 * Rows are deleted by the database; files are deleted here, because only the
 * Storage API (service_role) can remove objects. Called by pg_cron through
 * pg_net (see 0025 section C), so there is no user session: the call is
 * authenticated by the `X-Internal-Secret` header instead of a JWT
 * (`verify_jwt = false` in supabase/config.toml).
 *
 * ORDER MATTERS: the purge_* RPCs (PR 1.1, migration 0023) run FIRST and return
 * the `{ bucket, media_path }` rows they removed. Deleting files first would
 * open a race with a couple that re-pairs inside the 30-day retention window
 * (the restore would resurrect rows whose files are already gone).
 *
 * Response: { ok, snapsDeleted, couplesPurged, filesRemoved, errors }
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

type StorageRow = { bucket: string; media_path: string };

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/**
 * Constant-time string comparison. Deno has no `timingSafeEqual` for strings,
 * so compare byte-wise and fold the length difference into the result: the
 * loop always runs, and a length mismatch is a mismatch.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  const max = Math.max(left.length, right.length);
  for (let i = 0; i < max; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/** Storage returns a 404-ish error for objects that are already gone. */
function isMissingObject(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('not found') || lower.includes('404') || lower.includes('does not exist');
}

function groupByBucket(rows: StorageRow[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const row of rows) {
    const bucket = row?.bucket;
    const path = row?.media_path;
    if (typeof bucket !== 'string' || typeof path !== 'string') continue;
    if (bucket.length === 0 || path.trim().length === 0) continue;
    const paths = grouped.get(bucket) ?? [];
    paths.push(path);
    grouped.set(bucket, paths);
  }
  return grouped;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== 'POST' && request.method !== 'GET') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  // ── Mandatory auth guard (fail closed) ──────────────────────────────────
  const expected = Deno.env.get('GC_WEBHOOK_SECRET') ?? '';
  const provided = request.headers.get('X-Internal-Secret') ?? '';
  if (expected.length === 0 || provided.length === 0 || !constantTimeEquals(provided, expected)) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (supabaseUrl.length === 0 || serviceRoleKey.length === 0) {
    return json({ ok: false, error: 'missing_supabase_env' }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const errors: string[] = [];
  let filesRemoved = 0;

  // Counted before the purge: the RPC reports the media rows it removed, not
  // how many archived couples were swept, and the rows are gone afterwards.
  const { count: couplesPurged, error: countError } = await admin
    .from('couples')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'unpaired')
    .lte('purge_after', new Date().toISOString());
  if (countError) errors.push(`count_unpaired_couples: ${countError.message}`);

  // ── 1. Expired / consumed daily snaps ────────────────────────────────────
  const snapPurge = await admin.rpc('purge_expired_daily_snaps');
  if (snapPurge.error) {
    errors.push(`purge_expired_daily_snaps: ${snapPurge.error.message}`);
  }
  const snapRows = (snapPurge.data ?? []) as StorageRow[];

  // ── 2. Unpaired couples past the 30-day retention window ─────────────────
  const couplePurge = await admin.rpc('purge_expired_unpaired_couples');
  if (couplePurge.error) {
    errors.push(`purge_expired_unpaired_couples: ${couplePurge.error.message}`);
  }
  const coupleRows = (couplePurge.data ?? []) as StorageRow[];

  // ── 3. Remove the files the RPCs just orphaned ───────────────────────────
  const grouped = groupByBucket([...snapRows, ...coupleRows]);
  for (const [bucket, paths] of grouped) {
    const unique = [...new Set(paths)];
    const { data, error } = await admin.storage.from(bucket).remove(unique);

    if (error) {
      // A file that is already gone is not a failure.
      if (!isMissingObject(error.message)) {
        errors.push(`remove(${bucket}): ${error.message}`);
      }
      continue;
    }
    filesRemoved += data?.length ?? unique.length;
  }

  return json({
    ok: errors.length === 0,
    snapsDeleted: snapRows.length,
    couplesPurged: couplesPurged ?? 0,
    filesRemoved,
    errors,
  });
});
