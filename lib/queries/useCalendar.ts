import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { applyScope, coupleIdForInsert, type DataScope } from '../dataScope';
import type { CalendarItemRow } from '../database.types';
import type { Place } from '../../types/place';

/**
 * Query keys are keyed by the ownership scope (couple id when paired, user id
 * when solo) so caches never leak between the two states.
 */
const scopeKey = (scope: DataScope) => scope.coupleId ?? scope.userId ?? 'anonymous';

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
  monthEnd: string
): Promise<CalendarItem[]> {
  const { data, error } = await applyScope(
    (supabase as any)
      .from('calendar_items')
      .select('*, place:places(*)'),
    scope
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
  item: Omit<CalendarItemRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>
): Promise<CalendarItem> {
  const { data, error } = await (supabase as any)
    .from('calendar_items')
    .insert({ ...item, couple_id: coupleIdForInsert(scope) })
    .select('*, place:places(*)')
    .single();

  if (error) throw error;
  return data as CalendarItem;
}

async function updateCalendarItem(
  id: string,
  updates: Partial<CalendarItemRow>
): Promise<CalendarItem> {
  const { data, error } = await (supabase as any)
    .from('calendar_items')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*, place:places(*)')
    .single();

  if (error) throw error;
  return data as CalendarItem;
}

async function deleteCalendarItem(id: string): Promise<void> {
  const { error } = await (supabase as any)
    .from('calendar_items')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id);

  if (error) throw error;
}

/**
 * Calendar items within a month range for the caller's scope
 * (couple-shared when paired, own rows when solo).
 */
export function useCalendarMonth(
  scope: DataScope,
  monthStart: string,
  monthEnd: string
) {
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
    mutationFn: (item: Omit<CalendarItemRow, 'id' | 'couple_id' | 'created_at' | 'updated_at' | 'deleted_at'>) =>
      createCalendarItem(scope, item),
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
    (supabase as any)
      .from('calendar_items')
      .select('*, place:places(*)'),
    scope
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
  // Query all past planned calendar items in scope
  const { data, error } = await applyScope(
    (supabase as any)
      .from('calendar_items')
      .select('*, place:places(*)'),
    scope
  )
    .lt('starts_at', new Date().toISOString())
    .is('deleted_at', null)
    .eq('status', 'planned')
    .order('starts_at', { ascending: false });

  if (error) throw error;
  if (!data || data.length === 0) return null;

  // Query all memory logs in scope to find which items have already been logged.
  // We match by calendar_item_id or date/place.
  const { data: memories, error: memError } = await applyScope(
    (supabase as any)
      .from('memories')
      .select('calendar_item_id, place_id, memory_date'),
    scope
  ).is('deleted_at', null);

  if (memError) throw memError;

  const loggedItemIds = new Set((memories ?? []).map((m: any) => m.calendar_item_id).filter(Boolean));
  const loggedPlacesAndDates = new Set(
    (memories ?? []).map((m: any) => `${m.place_id}_${m.memory_date}`)
  );

  // Return the most recent past calendar item that has not been logged as a memory yet.
  for (const item of data) {
    const isLoggedById = loggedItemIds.has(item.id);
    const itemDateStr = item.starts_at.split('T')[0];
    const isLoggedByPlaceDate = item.place_id ? loggedPlacesAndDates.has(`${item.place_id}_${itemDateStr}`) : false;

    if (!isLoggedById && !isLoggedByPlaceDate) {
      return item as CalendarItem;
    }
  }

  return null;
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
    (supabase as any)
      .from('calendar_items')
      .select('*, place:places(*)'),
    scope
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
