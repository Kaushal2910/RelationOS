import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { applyScope, coupleIdForInsert, type DataScope } from '../dataScope';
import type { MemoryRow, MemoryMediaRow } from '../database.types';
import type { Place } from '../../types/place';

/**
 * Query keys are keyed by the ownership scope (couple id when paired, user id
 * when solo) so caches never leak between the two states.
 */
const scopeKey = (scope: DataScope) => scope.coupleId ?? scope.userId ?? 'anonymous';

export const memoryKeys = {
  byScope: (scope: DataScope) => ['memories', scopeKey(scope)] as const,
  byDate: (scope: DataScope, date: string) =>
    ['memories', scopeKey(scope), date] as const,
  byMonth: (scope: DataScope, monthStart: string, monthEnd: string) =>
    ['memories', scopeKey(scope), 'month', monthStart, monthEnd] as const,
  byId: (memoryId: string | undefined) => ['memories', memoryId] as const,
};

export interface Memory extends MemoryRow {
  place: Place | null;
  media: MemoryMediaRow[];
}

async function fetchMemoriesByDate(
  scope: DataScope,
  date: string
): Promise<Memory[]> {
  const { data, error } = await applyScope(
    (supabase as any)
      .from('memories')
      .select('*, place:places(*), media:memory_media(*)'),
    scope
  )
    .eq('memory_date', date)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as Memory[];
}

async function fetchMemoryById(memoryId: string): Promise<Memory> {
  const { data, error } = await (supabase as any)
    .from('memories')
    .select('*, place:places(*), media:memory_media(*)')
    .eq('id', memoryId)
    .single();

  if (error) throw error;
  return data as Memory;
}

async function createMemory(
  scope: DataScope,
  memory: Omit<MemoryRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>
): Promise<Memory> {
  const { data, error } = await (supabase as any)
    .from('memories')
    .insert({ ...memory, couple_id: coupleIdForInsert(scope) })
    .select('*, place:places(*), media:memory_media(*)')
    .single();

  if (error) throw error;
  return data as Memory;
}

async function updateMemory(
  id: string,
  updates: Partial<MemoryRow>
): Promise<Memory> {
  const { data, error } = await (supabase as any)
    .from('memories')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*, place:places(*), media:memory_media(*)')
    .single();

  if (error) throw error;
  return data as Memory;
}

async function deleteMemory(id: string): Promise<void> {
  const { error } = await (supabase as any)
    .from('memories')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id);

  if (error) throw error;
}

/**
 * Memories on a specific date for the caller's scope
 * (couple-shared when paired, own rows when solo).
 */
export function useMemoriesByDate(
  scope: DataScope,
  date: string
) {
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
    mutationFn: (memory: Omit<MemoryRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>) =>
      createMemory(scope, memory),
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: memoryKeys.byScope(scope) });
    },
  });
}

async function fetchRecentMemories(scope: DataScope, limit = 5): Promise<Memory[]> {
  const { data, error } = await applyScope(
    (supabase as any)
      .from('memories')
      .select('*, place:places(*), media:memory_media(*)'),
    scope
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
    (supabase as any)
      .from('memories')
      .select('*, place:places(*), media:memory_media(*)'),
    scope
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
