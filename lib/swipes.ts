import { supabase } from './supabase';
import type { SwipeDecision } from './database.types';

export interface SwipeResult {
  decision: SwipeDecision;
  /** True when the swipe completed a mutual match (0022 `record_swipe`). */
  matched: boolean;
}

export const SWIPE_RPC_ERROR = 'Could not save swipe. Try again.';

/**
 * Record a swipe through the definer `record_swipe` RPC (0022) — the RPC owns
 * the idempotency (unique user/place) and mutual-match detection; there is no
 * client-side match logic. Returns whether this swipe created a match so the
 * deck can celebrate it once (the Realtime wishlist INSERT is deduplicated
 * against this in `useDiscoveryStore`).
 */
export async function recordSwipe(
  userId: string,
  placeId: string,
  decision: SwipeDecision,
): Promise<SwipeResult> {
  const { data, error } = await supabase.rpc('record_swipe', {
    p_place_id: placeId,
    p_decision: decision,
  });
  if (error) throw new Error(SWIPE_RPC_ERROR, { cause: error });
  // RETURNS TABLE ⇒ PostgREST answers with a single-element array.
  const matched = data?.[0]?.matched ?? false;
  // `userId` is no longer sent (the RPC is scoped to auth.uid()); the
  // parameter stays for call-site stability.
  void userId;
  return { decision, matched };
}
