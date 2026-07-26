import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { logger } from '../logger';
import type { DailySnapRow } from '../database.types';
import { uploadMemoryPhoto, getSignedMemoryUrl } from '../storage';

export const dailySnapKeys = {
  byCouple: (coupleId: string | undefined) => ['daily_snaps', coupleId] as const,
  unread: (coupleId: string | undefined, userId: string | undefined) =>
    ['daily_snaps', coupleId, 'unread', userId] as const,
};

export interface DailySnapWithUrl extends DailySnapRow {
  signedUrl?: string;
}

// Fetch all snaps that have not exceeded their view limits yet for this couple
async function fetchActiveSnaps(coupleId: string): Promise<DailySnapRow[]> {
  const { data, error } = await (supabase as any)
    .from('daily_snaps')
    .select('*')
    .eq('couple_id', coupleId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as DailySnapRow[];
}

// Increment views on a snap. If limit reached, soft delete it
async function viewSnap(id: string, currentViews: number, limit: number): Promise<void> {
  const nextViews = currentViews + 1;
  const updates: Partial<DailySnapRow> = { views_count: nextViews };

  if (nextViews >= limit) {
    updates.deleted_at = new Date().toISOString();
  }

  const { error } = await (supabase as any)
    .from('daily_snaps')
    .update(updates)
    .eq('id', id);

  if (error) throw error;
}

async function createDailySnap(
  coupleId: string,
  senderId: string,
  fileUri: string,
  caption: string | null,
  viewMode: 'once' | 'twice'
): Promise<DailySnapRow> {
  // We use the storage module's upload method configured for couple folders
  // ponytail: Reuses the memory photo upload helper, but moves it to the daily-snaps bucket by overriding. Upgrade to modular storage config in V2.
  const fileName = `${Date.now()}_snap.jpg`;
  const fileObj = { uri: fileUri, name: fileName, type: 'image/jpeg' };

  const tempSnapId = Math.random().toString(36).substring(2, 15);
  const storagePath = `${coupleId}/${tempSnapId}_${fileName}`;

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

  const { data, error: uploadErr } = await supabase.storage
    .from('daily-snaps')
    .upload(storagePath, blob, {
      contentType: 'image/jpeg',
      upsert: false,
    });

  if (uploadErr) throw uploadErr;

  const { data: row, error: insertErr } = await (supabase as any)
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
      const filtered = snaps.filter(snap => {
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
        })
      );

      return resolved as DailySnapWithUrl[];
    },
    enabled: !!coupleId && !!userId,
    staleTime: 10_000,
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
    mutationFn: ({ id, currentViews, limit }: { id: string; currentViews: number; limit: number }) =>
      viewSnap(id, currentViews, limit),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: dailySnapKeys.byCouple(coupleId) });
    },
  });
}
