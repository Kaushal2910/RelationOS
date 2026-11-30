import { useSessionStore } from '../stores/session';
import { useProfile } from './queries/useProfile';

/**
 * Data ownership scope (Migration 0015 "Solo Mode").
 *
 * Rows in calendar_items / memories / wishlist are scoped by the existing
 * `created_by` column when the user is solo, and by `couple_id` when paired
 * (RLS: `created_by = auth.uid() OR couple_id = current_couple_id()`).
 * Hooks and screens pass this scope instead of a bare coupleId so solo users
 * own their data and paired users share it.
 */
export interface DataScope {
  userId: string | undefined;
  coupleId: string | undefined;
  /** True when the user is onboarded but not paired. */
  isSolo: boolean;
}

/** Composes the session + profile queries every screen already makes. */
export function useDataScope(): DataScope {
  const userId = useSessionStore((s) => s.session?.user.id);
  const { data: profile } = useProfile(userId);
  const coupleId = profile?.couple_id ?? undefined;
  return { userId, coupleId, isSolo: !coupleId };
}

/**
 * Applies the ownership filter to a supabase query builder.
 * Paired → `.eq('couple_id', …)` (shared rows); solo → `.eq('created_by', …)`
 * (own rows). Builders are `any`-cast throughout the codebase already.
 */
export function applyScope<T>(qb: T, scope: DataScope): T {
  const b = qb as any;
  return (
    scope.coupleId ? b.eq('couple_id', scope.coupleId) : b.eq('created_by', scope.userId)
  ) as T;
}

/** `couple_id` payload for inserts: null when solo (row stays private via created_by). */
export function coupleIdForInsert(scope: DataScope): string | null {
  return scope.coupleId ?? null;
}
