import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { applyScope, coupleIdForInsert, type DataScope } from '../dataScope';
import { scopeKey } from '../scope';
import type { CalendarItemRow } from '../database.types';
import type { Place } from '../../types/place';

// Query keys are keyed by the ownership scope (couple id when paired, user id
// when solo) so caches never leak between the two states.

export const calendarKeys = {
  byScope: (scope: DataScope) => ['calendar', scopeKey(scope)] as const,
  byMonth: (scope: DataScope, monthStart: string, monthEnd: string) =>
    ['calendar', scopeKey(scope), monthStart, monthEnd] as const,
};

export interface CalendarItem extends CalendarItemRow {
  place: Place | null;
}

async function fetchCalendarMonth(
  scope: DataScope,
  monthStart: string,
  monthEnd: string,
): Promise<CalendarItem[]> {
  const { data, error } = await applyScope(
    supabase.from('calendar_items').select('*, place:places(*)'),
    scope,
  )
    .gte('starts_at', monthStart)
    .lte('starts_at', monthEnd)
    .is('deleted_at', null)
    .order('starts_at', { ascending: true });

  if (error) throw error;
  return (data ?? []) as CalendarItem[];
}

async function createCalendarItem(
  scope: DataScope,
  item: Omit<CalendarItemRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>,
): Promise<CalendarItem> {
  const { data, error } = await supabase
    .from('calendar_items')
    .insert({ ...item, couple_id: coupleIdForInsert(scope) })
    .select('*, place:places(*)')
    .single();

  if (error) throw error;
  return data as CalendarItem;
}

async function updateCalendarItem(
  id: string,
  updates: Partial<CalendarItemRow>,
): Promise<CalendarItem> {
  const { data, error } = await supabase
    .from('calendar_items')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*, place:places(*)')
    .single();

  if (error) throw error;
  return data as CalendarItem;
}

async function deleteCalendarItem(id: string): Promise<void> {
  const { error } = await supabase
    .from('calendar_items')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id);

  if (error) throw error;
}

/**
 * Calendar items within a month range for the caller's scope
 * (couple-shared when paired, own rows when solo).
 */
export function useCalendarMonth(scope: DataScope, monthStart: string, monthEnd: string) {
  return useQuery({
    queryKey: calendarKeys.byMonth(scope, monthStart, monthEnd),
    queryFn: () => fetchCalendarMonth(scope, monthStart, monthEnd),
    staleTime: 60_000,
    enabled: !!scope.userId,
  });
}

/**
 * Create a new calendar item. Solo users get couple_id = null (private row);
 * paired users write to the shared couple scope.
 */
export function useCreateCalendarItem(scope: DataScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (
      item: Omit<CalendarItemRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>,
    ) => createCalendarItem(scope, item),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: calendarKeys.byScope(scope) });
    },
  });
}

/**
 * Update an existing calendar item.
 */
export function useUpdateCalendarItem(scope: DataScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<CalendarItemRow> }) =>
      updateCalendarItem(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: calendarKeys.byScope(scope) });
    },
  });
}

/**
 * Delete a calendar item (soft delete).
 */
export function useDeleteCalendarItem(scope: DataScope) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => deleteCalendarItem(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: calendarKeys.byScope(scope) });
    },
  });
}

async function fetchNextCalendarItem(scope: DataScope): Promise<CalendarItem | null> {
  const { data, error } = await applyScope(
    supabase.from('calendar_items').select('*, place:places(*)'),
    scope,
  )
    .gte('starts_at', new Date().toISOString())
    .is('deleted_at', null)
    .eq('status', 'planned')
    .order('starts_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data as CalendarItem | null;
}

/**
 * Fetch the single next upcoming planned calendar item.
 */
export function useNextCalendarItem(scope: DataScope) {
  return useQuery({
    queryKey: ['calendar', scopeKey(scope), 'next'],
    queryFn: () => fetchNextCalendarItem(scope),
    enabled: !!scope.userId,
    staleTime: 30_000,
  });
}

async function fetchUnloggedPastCalendarItem(scope: DataScope): Promise<CalendarItem | null> {
  // The definer `get_unlogged_past_calendar_item` RPC (0023) does the whole
  // "past planned item with no matching memory" scan server-side in one
  // round trip — the old JS diff re-downloaded every past item + every memory
  // (O(history) traffic) on the dashboard.
  const { data, error } = await supabase.rpc('get_unlogged_past_calendar_item', {
    // Paired users pass the couple scope explicitly; solo users get their own
    // created_by-scoped set from the RPC's auth.uid() fallback.
    p_couple_id: scope.coupleId ?? undefined,
  });
  if (error) throw error;
  const row = (data ?? [])[0];
  // The RPC's table return has no `place` join — the dashboard only reads
  // title / starts_at / place_id from this row.
  return row ? ({ ...row, place: null } as CalendarItem) : null;
}

/**
 * Fetch the most recent past calendar item that doesn't have an associated logged memory.
 */
export function useUnloggedPastCalendarItem(scope: DataScope) {
  return useQuery({
    queryKey: ['calendar', scopeKey(scope), 'unlogged_past'],
    queryFn: () => fetchUnloggedPastCalendarItem(scope),
    enabled: !!scope.userId,
    staleTime: 10_000,
  });
}

async function fetchCalendarItemById(scope: DataScope, id: string): Promise<CalendarItem | null> {
  const { data, error } = await applyScope(
    supabase.from('calendar_items').select('*, place:places(*)'),
    scope,
  )
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();

  if (error) throw error;
  return data as CalendarItem | null;
}

/**
 * Fetch a single calendar item by ID (for edit screen).
 */
export function useCalendarItemById(scope: DataScope, id: string | undefined) {
  return useQuery({
    queryKey: ['calendar', scopeKey(scope), id],
    queryFn: () => fetchCalendarItemById(scope, id as string),
    enabled: !!scope.userId && !!id,
    staleTime: 30_000,
  });
}
