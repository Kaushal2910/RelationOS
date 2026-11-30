/**
 * delete-account — self-service account deletion (migration 0025).
 *
 * Replaces the client-side best-effort flow (lib/auth.ts) with a server-side
 * one, so the Storage objects cannot be left behind when the app is killed
 * mid-deletion. Identity comes from the verified JWT only — a body-supplied
 * user id is never trusted, so a caller can only ever delete themselves
 * (`verify_jwt = true` in supabase/config.toml).
 *
 * STEPS (order matters):
 *  1. get_user_storage_paths(user.id) → remove owned objects from avatars,
 *     memory-media and daily-snaps. RLS storage deletes are impossible once the
 *     auth user is gone, hence storage first.
 *  2. prepare_user_for_deletion(user.id) → dismantles the pair, deletes only
 *     the departing user's rows, leaves the surviving partner intact (0025).
 *  3. auth.admin.deleteUser(user.id) → hard-delete the auth user; every
 *     remaining FK is CASCADE / SET NULL, so this cannot fail on a constraint.
 *
 * Response: { ok: true } — or { ok: false, error } with a 4xx/5xx status.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

type StorageRow = { bucket: string; media_path: string };

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function bearerToken(request: Request): string {
  const header = request.headers.get('Authorization') ?? request.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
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
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (supabaseUrl.length === 0 || serviceRoleKey.length === 0) {
    return json({ ok: false, error: 'missing_supabase_env' }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── Identity: verified JWT only ─────────────────────────────────────────
  const token = bearerToken(request);
  if (token.length === 0) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  const { data: userData, error: userError } = await admin.auth.getUser(token);
  const userId = userData?.user?.id;
  if (userError || !userId) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  // ── 1. Owned storage objects (best-effort: never block the deletion) ────
  const pathsResult = await admin.rpc('get_user_storage_paths', { p_user_id: userId });
  const storageErrors: string[] = [];
  if (pathsResult.error) {
    storageErrors.push(`get_user_storage_paths: ${pathsResult.error.message}`);
  } else {
    const grouped = groupByBucket((pathsResult.data ?? []) as StorageRow[]);
    for (const [bucket, paths] of grouped) {
      const unique = [...new Set(paths)];
      const { error } = await admin.storage.from(bucket).remove(unique);
      if (error && !isMissingObject(error.message)) {
        storageErrors.push(`remove(${bucket}): ${error.message}`);
      }
    }
  }

  // ── 2. Database cleanup (partner + shared rows preserved) ───────────────
  const prepared = await admin.rpc('prepare_user_for_deletion', { p_user_id: userId });
  if (prepared.error) {
    return json({ ok: false, error: `prepare_user_for_deletion: ${prepared.error.message}` }, 500);
  }

  // ── 3. Auth user ────────────────────────────────────────────────────────
  const deleted = await admin.auth.admin.deleteUser(userId);
  if (deleted.error) {
    return json({ ok: false, error: `delete_user: ${deleted.error.message}` }, 500);
  }

  if (storageErrors.length > 0) {
    console.warn('[delete-account] residual storage objects', storageErrors);
  }

  return json({ ok: true });
});
