import { supabase } from './supabase';
import { logger } from './logger';

const MEMORY_MEDIA_BUCKET = 'memory-media';

/**
 * Upload abuse guard (2026-08-09): reject files larger than 10MB client-side.
 * Server-side enforcement is a manual task (Supabase storage limits / edge
 * function) — see MANUAL_TASKS.md. Camera photos are ~3-6MB and get resized
 * to <=1600px (~200-400KB) by lib/imageResize.ts before upload, so 10MB is a
 * generous ceiling for legit content.
 */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_UPLOAD_MSG = 'Image is too large (max 10 MB). Choose a smaller photo.';

function assertBlobSize(blob: Blob): void {
  if (blob.size > MAX_UPLOAD_BYTES) throw new Error(MAX_UPLOAD_MSG);
}

/**
 * Upload a photo to the memory-media bucket.
 * Returns the public URL path (not a full URL - use getSignedUrl to fetch).
 *
 * Storage layout: `${ownerId}/${memoryId}_${ts}_${name}` where ownerId is the
 * couple id when paired or the user id when solo — matches the owner-folder
 * storage policy (migration 0015). The memoryId prefix keeps media traceable
 * per memory within the owner folder.
 */
export async function uploadMemoryPhoto(
  ownerId: string,
  memoryId: string,
  file: { uri: string; name: string; type: string },
): Promise<string> {
  const fileName = `${ownerId}/${memoryId}_${Date.now()}_${file.name}`;

  // Convert React Native file URI to blob using XMLHttpRequest
  const blob = await new Promise<Blob>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = function () {
      resolve(xhr.response);
    };
    xhr.onerror = function (e) {
      logger.error('[storage] Blob conversion failed', e);
      reject(new TypeError('Network request failed'));
    };
    xhr.responseType = 'blob';
    xhr.open('GET', file.uri, true);
    xhr.send(null);
  });

  assertBlobSize(blob);

  const { data, error } = await supabase.storage.from(MEMORY_MEDIA_BUCKET).upload(fileName, blob, {
    contentType: file.type || 'image/jpeg',
    upsert: false,
  });

  if (error) throw error;
  return data.path;
}

/**
 * Upload an avatar to the public 'avatars' bucket.
 * Returns the public URL of the uploaded avatar.
 */
export async function uploadAvatar(
  userId: string,
  file: { uri: string; name: string; type: string },
): Promise<string> {
  const fileName = `${userId}/${Date.now()}_${file.name}`;

  // Convert React Native file URI to blob using XMLHttpRequest
  const blob = await new Promise<Blob>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = function () {
      resolve(xhr.response);
    };
    xhr.onerror = function (e) {
      logger.error('[storage] Blob conversion failed', e);
      reject(new TypeError('Network request failed'));
    };
    xhr.responseType = 'blob';
    xhr.open('GET', file.uri, true);
    xhr.send(null);
  });

  assertBlobSize(blob);

  const { data, error } = await supabase.storage.from('avatars').upload(fileName, blob, {
    contentType: file.type || 'image/jpeg',
    upsert: true,
  });

  if (error) throw error;

  const {
    data: { publicUrl },
  } = supabase.storage.from('avatars').getPublicUrl(data.path);

  return publicUrl;
}

/**
 * Get a signed URL for a memory media file.
 * This is required because the memory-media bucket is private.
 */
export async function getSignedMemoryUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(MEMORY_MEDIA_BUCKET)
    .createSignedUrl(path, 3600); // 1 hour expiry

  if (error) throw error;
  return data.signedUrl;
}

/**
 * Delete a memory media file from storage.
 */
export async function deleteMemoryPhoto(path: string): Promise<void> {
  const { error } = await supabase.storage.from(MEMORY_MEDIA_BUCKET).remove([path]);

  if (error) throw error;
}

/*
 * Throwaway path prefixes for "upload-before-insert" flows (PR 1.2): the
 * memory id isn't known when photos go to Storage first, so files sit under
 * `<owner>/ref_<unique>-<name>` until the memory row exists and the media
 * rows reference the exact paths. Module-scoped so the monotonic counter is
 * never called during React render.
 */
let uploadRefCounter = 0;

export function nextUploadPathRef(): string {
  uploadRefCounter += 1;
  return `ref_${Date.now()}_${uploadRefCounter}`;
}

/**
 * Extract an avatar's object path from its public URL (robust, PR 1.2).
 *
 * Uses URL parsing (with a graceful string fallback because RN's global URL
 * needs the polyfill bootstrapped) instead of the brittle
 * split/join string-surgery the edit-profile screen used. Returns null for
 * external/social avatar URLs or any URL not under this user's folder —
 * deleting another user's avatar object must never happen.
 */
export function avatarPathFromUrl(
  avatarUrl: string | null | undefined,
  userId: string | null | undefined,
): string | null {
  if (!avatarUrl || !userId) return null;
  const marker = '/storage/v1/object/public/avatars/';
  let path: string | null = null;
  try {
    const url = new URL(avatarUrl);
    path = url.pathname; // e.g. /storage/v1/object/public/avatars/<uid>/...
  } catch {
    const idx = avatarUrl.indexOf(marker);
    if (idx !== -1) path = avatarUrl.slice(idx + 1);
  }
  if (!path) return null;
  const objectPath = decodeURIComponent(path.startsWith('/') ? path.slice(1) : path);
  return objectPath.startsWith(`${userId}/`) ? objectPath : null;
}

/**
 * Sign multiple memory-media paths in ONE round trip with the native
 * `createSignedUrls(paths, ttl)` call. Storage enforces object RLS per path,
 * so no definer RPC is needed (the old `sign_media_urls` RPC was dropped in
 * migration 0023 together with the `storage.create_signed_urls` call it broke
 * on). Only the paths Storage could not sign fall back to per-path signing.
 * Cost hardening 2026-08-09: memory detail + dashboard collage no longer make
 * N sequential requests.
 */
export async function signMemoryUrlsBatch(paths: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (paths.length === 0) return result;

  try {
    const { data, error } = await supabase.storage
      .from(MEMORY_MEDIA_BUCKET)
      .createSignedUrls(paths, 3600); // 1 hour expiry, same as single-path
    if (!error && data) {
      for (const row of data) {
        if (row.path && row.signedUrl) result.set(row.path, row.signedUrl);
      }
      if (result.size === paths.length) return result; // full success, done
    }
  } catch {
    // fall through to per-path signing
  }

  const missing = paths.filter((p) => !result.has(p));
  const settled = await Promise.allSettled(
    missing.map(async (p) => ({ p, url: await getSignedMemoryUrl(p) })),
  );
  for (const s of settled) {
    if (s.status === 'fulfilled') result.set(s.value.p, s.value.url);
  }
  return result;
}

/**
 * Get multiple signed URLs for memory media (parallelized — no sequential N+1).
 */
export async function getSignedMemoryUrls(paths: string[]): Promise<Map<string, string>> {
  return signMemoryUrlsBatch(paths);
}
