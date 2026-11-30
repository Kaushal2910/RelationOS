import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { logger } from '../logger';
import type { DailySnapRow } from '../database.types';
import { MAX_UPLOAD_BYTES } from '../storage';

export const dailySnapKeys = {
  byCouple: (coupleId: string | undefined) => ['daily_snaps', coupleId] as const,
};

export interface DailySnapWithUrl extends DailySnapRow {
  signedUrl?: string;
}

/** Extension → MIME map for supported snap image formats. */
const SNAP_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  heif: 'image/heif',
  webp: 'image/webp',
  gif: 'image/gif',
};

/**
 * Derive the MIME type of a local file URI from its extension (best effort).
 * Returns null for anything that isn't a supported image.
 */
export function detectSnapImageType(fileUri: string): string | null {
  const clean = fileUri.toLowerCase().split('?')[0].split('#')[0];
  const dot = clean.lastIndexOf('.');
  if (dot === -1) return null;
  return SNAP_EXT_TO_MIME[clean.slice(dot + 1)] ?? null;
}

/** File extensions that are definitely NOT a snap image (fast-path reject). */
const KNOWN_NON_IMAGE_EXT = new Set([
  'mp4',
  'mov',
  'avi',
  'mkv',
  'webm',
  'm4v',
  '3gp',
  'mp3',
  'wav',
  'm4a',
  'aac',
  'ogg',
  'flac',
  'zip',
  'pdf',
  'txt',
  'csv',
  'json',
  'xml',
  'doc',
  'docx',
  'html',
  'htm',
]);

/**
 * Fast-path datatype check for the UI. Snaps must be images — obviously
 * non-image files are rejected up front. Unknown extensions are let through
 * here; the authoritative check runs on the converted blob's MIME inside
 * createDailySnap (some Android camera pickers return extension-less
 * content:// URIs for perfectly valid images).
 */
export function validateSnapImage(fileUri: string | undefined | null): string | null {
  if (!fileUri) return 'No image selected.';
  const clean = fileUri.toLowerCase().split('?')[0].split('#')[0];
  const dot = clean.lastIndexOf('.');
  const ext = dot === -1 ? '' : clean.slice(dot + 1);
  if (ext && KNOWN_NON_IMAGE_EXT.has(ext)) {
    return 'Unsupported file type. Daily snaps must be an image (JPEG, PNG, HEIC, WebP).';
  }
  return null;
}

// Fetch all snaps that have not exceeded their view limits yet for this couple
async function fetchActiveSnaps(coupleId: string): Promise<DailySnapRow[]> {
  const { data, error } = await supabase
    .from('daily_snaps')
    .select('*')
    .eq('couple_id', coupleId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as DailySnapRow[];
}

// Increment views on a snap via the definer view_daily_snap() RPC (0023). The
// RPC enforces couple scoping, rejects expired/consumed snaps and never lets
// the sender consume their own views. It returns { views_count, consumed,
// media_path }: `consumed` is true once the snap is fully viewed (view_mode
// once/twice), which is when the client hard-deletes the storage file instead
// of leaving soft-orphans. `consumed_at` (not deleted_at) tracks that state, so
// a viewed snap no longer breaks the couple's streak.
async function viewSnapRpc(snapId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('view_daily_snap', { p_snap_id: snapId });
  if (error) throw error;
  // RETURNS TABLE ⇒ PostgREST always answers with a single-element array.
  return data?.[0]?.consumed ?? false;
}

async function createDailySnap(
  coupleId: string,
  senderId: string,
  fileUri: string,
  caption: string | null,
  viewMode: 'once' | 'twice',
): Promise<DailySnapRow> {
  // Fast-path: obviously non-image files never reach the network.
  const typeError = validateSnapImage(fileUri);
  if (typeError) throw new Error(typeError);

  const extMime = detectSnapImageType(fileUri);
  const tempSnapId = Math.random().toString(36).substring(2, 15);

  // Convert React Native file URI to blob using XMLHttpRequest
  const blob = await new Promise<Blob>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = () => resolve(xhr.response);
    xhr.onerror = (e) => {
      logger.error('[storage] Blob conversion failed', e);
      reject(new TypeError('Network request failed'));
    };
    xhr.responseType = 'blob';
    xhr.open('GET', fileUri, true);
    xhr.send(null);
  });

  // Upload abuse guard: reject oversized files before they hit the network
  // (server-side size/MIME enforcement is a manual task — see MANUAL_TASKS.md).
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image is too large (max 10 MB). Choose a smaller photo.');
  }

  // Authoritative datatype check. The blob's reported MIME (OS-provided)
  // wins when present; otherwise we trust a known image extension. Anything
  // that is clearly not an image is rejected before upload.
  const reportedMime = (blob.type || '').trim().toLowerCase();
  const isImage =
    (reportedMime && reportedMime.startsWith('image/')) || (!reportedMime && extMime !== null);
  if (!isImage) {
    throw new Error('Unsupported file type. Daily snaps must be an image (JPEG, PNG, HEIC, WebP).');
  }
  const mimeType =
    reportedMime && reportedMime.startsWith('image/') ? reportedMime : (extMime as string);
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1];
  const storagePath = `${coupleId}/${tempSnapId}_${Date.now()}_snap.${ext}`;

  const { data, error: uploadErr } = await supabase.storage
    .from('daily-snaps')
    .upload(storagePath, blob, {
      contentType: mimeType,
      upsert: false,
    });

  if (uploadErr) throw uploadErr;

  const { data: row, error: insertErr } = await supabase
    .from('daily_snaps')
    .insert({
      couple_id: coupleId,
      sender_id: senderId,
      media_path: data.path,
      caption,
      view_mode: viewMode,
      views_count: 0,
    })
    .select('*')
    .single();

  if (insertErr) throw insertErr;
  return row as DailySnapRow;
}

export function useActiveSnaps(coupleId: string | undefined, userId: string | undefined) {
  return useQuery({
    queryKey: dailySnapKeys.byCouple(coupleId),
    queryFn: async () => {
      const snaps = await fetchActiveSnaps(coupleId as string);

      // Filter out snaps that are already fully viewed by the current user
      const filtered = snaps.filter((snap) => {
        const isSender = snap.sender_id === userId;
        const limit = snap.view_mode === 'once' ? 1 : 2;
        // The sender can see their own sent snaps in history, but partner is constrained by views_count
        if (!isSender && snap.views_count >= limit) return false;
        return true;
      });

      // Fetch signed URLs for these snaps
      const resolved = await Promise.all(
        filtered.map(async (snap) => {
          try {
            const { data, error } = await supabase.storage
              .from('daily-snaps')
              .createSignedUrl(snap.media_path, 3600);
            if (error) throw error;
            return { ...snap, signedUrl: data.signedUrl };
          } catch (e) {
            logger.error('[useActiveSnaps] URL signing failed', e);
            return snap;
          }
        }),
      );

      return resolved as DailySnapWithUrl[];
    },
    enabled: !!coupleId && !!userId,
    // 60s instead of 10s: signing URLs on every 10s refetch was pure churn.
    staleTime: 60_000,
  });
}

export function useSendDailySnap(coupleId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      senderId,
      fileUri,
      caption,
      viewMode,
    }: {
      senderId: string;
      fileUri: string;
      caption: string | null;
      viewMode: 'once' | 'twice';
    }) => createDailySnap(coupleId as string, senderId, fileUri, caption, viewMode),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: dailySnapKeys.byCouple(coupleId) });
    },
  });
}

export function useViewDailySnap(coupleId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, mediaPath }: { id: string; mediaPath?: string | null }) => {
      const fullyViewed = await viewSnapRpc(id);
      if (fullyViewed && mediaPath) {
        // Hard-delete the storage object once the snap is fully consumed —
        // previously the file lingered forever (soft-delete only).
        await supabase.storage
          .from('daily-snaps')
          .remove([mediaPath])
          .catch(() => {});
      }
      return fullyViewed;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: dailySnapKeys.byCouple(coupleId) });
    },
  });
}
