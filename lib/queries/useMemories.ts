import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { applyScope, coupleIdForInsert, type DataScope } from '../dataScope';
import { uploadMemoryPhoto, deleteMemoryPhoto } from '../storage';
import { scopeKey } from '../scope';
import type { MemoryRow, MemoryMediaRow } from '../database.types';
import type { Place } from '../../types/place';

// Query keys are keyed by the ownership scope (couple id when paired, user id
// when solo) so caches never leak between the two states.

export const memoryKeys = {
  byScope: (scope: DataScope) => ['memories', scopeKey(scope)] as const,
  byDate: (scope: DataScope, date: string) => ['memories', scopeKey(scope), date] as const,
  byMonth: (scope: DataScope, monthStart: string, monthEnd: string) =>
    ['memories', scopeKey(scope), 'month', monthStart, monthEnd] as const,
  byId: (memoryId: string | undefined) => ['memories', memoryId] as const,
};

export interface Memory extends MemoryRow {
  place: Place | null;
  media: MemoryMediaRow[];
}

async function fetchMemoriesByDate(scope: DataScope, date: string): Promise<Memory[]> {
  const { data, error } = await applyScope(
    supabase.from('memories').select('*, place:places(*), media:memory_media(*)'),
    scope,
  )
    .eq('memory_date', date)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as Memory[];
}

async function fetchMemoryById(memoryId: string): Promise<Memory> {
  const { data, error } = await supabase
    .from('memories')
    .select('*, place:places(*), media:memory_media(*)')
    .eq('id', memoryId)
    .single();

  if (error) throw error;
  return data as Memory;
}

async function createMemory(
  scope: DataScope,
  memory: Omit<MemoryRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>,
  /** Explicit scope override: null forces a PERSONAL (only-me) memory. */
  coupleIdOverride?: string | null,
): Promise<Memory> {
  const { data, error } = await supabase
    .from('memories')
    .insert({
      ...memory,
      couple_id: coupleIdOverride === undefined ? coupleIdForInsert(scope) : coupleIdOverride,
    })
    .select('*, place:places(*), media:memory_media(*)')
    .single();

  if (error) throw error;
  return data as Memory;
}

async function updateMemory(id: string, updates: Partial<MemoryRow>): Promise<Memory> {
  const { data, error } = await supabase
    .from('memories')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*, place:places(*), media:memory_media(*)')
    .single();

  if (error) throw error;
  return data as Memory;
}

async function deleteMemory(id: string): Promise<void> {
  const { error } = await supabase
    .from('memories')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id);

  if (error) throw error;
}

/** Best-effort row cleanup when a memory is hard-removed. */
export async function deleteMemoryMediaRows(memoryId: string): Promise<void> {
  const { error } = await supabase.from('memory_media').delete().eq('memory_id', memoryId);
  if (error) throw error;
}

/**
 * Attach one uploaded photo to a memory (`memory_media` row). Lives here —
 * not on the screens — so the memory/[id] + memory/log screens stop poking
 * the table directly (PR 1.2 query-layer refactor).
 */
export async function insertMemoryMedia(input: {
  memoryId: string;
  url: string;
  type?: string;
  position: number;
}): Promise<void> {
  const { error } = await supabase.from('memory_media').insert({
    memory_id: input.memoryId,
    url: input.url,
    type: input.type ?? 'photo',
    position: input.position,
  });
  if (error) throw error;
}

/**
 * Upload photos FIRST, then attach rows, then return the storage paths so a
 * failed `memory_media`/`memories` insert can best-effort remove the
 * uploaded objects (no orphan Storage files, no empty memories).
 */
export async function uploadAndAttachMemoryPhotos(input: {
  ownerId: string;
  memoryId: string;
  uris: string[];
  startPosition: number;
  onUploaded?: (path: string) => void;
}): Promise<string[]> {
  const uploadedPaths: string[] = [];
  try {
    for (let i = 0; i < input.uris.length; i++) {
      const uri = input.uris[i];
      // Loop index keeps fallback names unique; no impure Date.now() in render.
      const name = uri.split('/').pop() || `photo_${input.startPosition + i}.jpg`;
      const path = await uploadMemoryPhoto(input.ownerId, input.memoryId, {
        uri,
        name,
        type: 'image/jpeg',
      });
      uploadedPaths.push(path);
      input.onUploaded?.(path);
      await insertMemoryMedia({
        memoryId: input.memoryId,
        url: path,
        position: input.startPosition + i,
      });
    }
    return uploadedPaths;
  } catch (err) {
    // Re-throw; the caller decides whether to clean the orphaned uploads.
    throw err;
  }
}

/** Best-effort delete of uploaded storage objects (catch-block cleanup). */
export async function removeUploadedMemoryPhotos(paths: string[]): Promise<void> {
  await Promise.all(
    paths.map((p) =>
      deleteMemoryPhoto(p).then(
        () => {},
        () => {}, // swallowed individually
      ),
    ),
  );
}

/**
 * Memories on a specific date for the caller's scope
 * (couple-shared when paired, own rows when solo).
 */
export function useMemoriesByDate(scope: DataScope, date: string) {
  return useQuery({
    queryKey: memoryKeys.byDate(scope, date),
    queryFn: () => fetchMemoriesByDate(scope, date),
    staleTime: 60_000,
    enabled: !!scope.userId,
  });
}

/**
 * Single memory by ID.
 */
export function useMemoryById(memoryId: string | undefined) {
  return useQuery({
    queryKey: memoryKeys.byId(memoryId),
    queryFn: () => fetchMemoryById(memoryId as string),
    staleTime: 60_000,
    enabled: !!memoryId,
  });
}

/**
 * Create a new memory. Solo users get couple_id = null (private until they
 * explicitly share it); paired users write to the shared couple scope.
 */
export function useCreateMemory(scope: DataScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (
      input: Omit<MemoryRow, 'id' | 'created_at' | 'updated_at' | 'deleted_at'> & {
        /** couple_id present ⇒ explicit personal/shared choice (null = personal). */
        couple_id?: string | null;
      },
    ) => {
      const { couple_id, ...rest } = input;
      return createMemory(
        scope,
        rest as Omit<MemoryRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>,
        couple_id, // undefined = classic solo/paired default
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: memoryKeys.byScope(scope) });
    },
  });
}

/**
 * Update an existing memory (also used to share a private memory with the
 * partner by setting couple_id).
 */
export function useUpdateMemory(scope: DataScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<MemoryRow> }) =>
      updateMemory(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: memoryKeys.byScope(scope) });
    },
  });
}

/**
 * Delete a memory (soft delete).
 */
export function useDeleteMemory(scope: DataScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => deleteMemory(id),
    onSuccess: (_result, id) => {
      queryClient.invalidateQueries({ queryKey: memoryKeys.byScope(scope) });
      // The detail-screen cache also drops immediately (it is keyed by id
      // without the scope segment, so byScope alone never hit it).
      queryClient.invalidateQueries({ queryKey: memoryKeys.byId(id) });
    },
  });
}

async function fetchRecentMemories(scope: DataScope, limit = 5): Promise<Memory[]> {
  const { data, error } = await applyScope(
    supabase.from('memories').select('*, place:places(*), media:memory_media(*)'),
    scope,
  )
    .is('deleted_at', null)
    .order('memory_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data ?? []) as Memory[];
}

/**
 * Fetch the recent logged memories in scope (for collage / history).
 */
export function useRecentMemories(scope: DataScope, limit = 5) {
  return useQuery({
    queryKey: ['memories', scopeKey(scope), 'recent', limit],
    queryFn: () => fetchRecentMemories(scope, limit),
    enabled: !!scope.userId,
    staleTime: 30_000,
  });
}

async function fetchLatestMemory(scope: DataScope): Promise<Memory | null> {
  const { data, error } = await applyScope(
    supabase.from('memories').select('*, place:places(*), media:memory_media(*)'),
    scope,
  )
    .is('deleted_at', null)
    .order('memory_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data as Memory | null;
}

/**
 * Memories across a month range in scope (calendar screen's mood dots).
 */
export function useMemoriesByMonth(scope: DataScope, monthStart: string, monthEnd: string) {
  return useQuery({
    queryKey: memoryKeys.byMonth(scope, monthStart, monthEnd),
    queryFn: async (): Promise<Memory[]> => {
      const { data, error } = await applyScope(
        supabase.from('memories').select('*, place:places(*), media:memory_media(*)'),
        scope,
      )
        .gte('memory_date', monthStart)
        .lte('memory_date', monthEnd)
        .is('deleted_at', null)
        .order('memory_date', { ascending: true });
      if (error) throw error;
      return (data ?? []) as Memory[];
    },
    staleTime: 60_000,
    enabled: !!scope.userId,
  });
}

/**
 * Fetch the single latest logged memory in scope.
 */
export function useLatestMemory(scope: DataScope) {
  return useQuery({
    queryKey: ['memories', scopeKey(scope), 'latest'],
    queryFn: () => fetchLatestMemory(scope),
    enabled: !!scope.userId,
    staleTime: 30_000,
  });
}
