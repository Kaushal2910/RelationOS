import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { logger } from '../logger';
import { DECK_PAGE_SIZE } from '../deckQueue';
import type { Place } from '../../types/place';

export const deckKeys = {
  filtered: (
    userId: string | undefined,
    city?: string,
    moods?: string[],
    priceLevel?: number,
    lat?: number,
    lng?: number,
  ) => ['deck', userId, city, moods, priceLevel, lat, lng] as const,
};

export interface DeckParams {
  userId: string | undefined;
  city?: string;
  moods?: string[];
  priceLevel?: number;
  /** Optional GPS coords (explicit "Use my location" taps only). */
  lat?: number;
  lng?: number;
  limit?: number;
}

interface DeckArgs {
  userId: string;
  city?: string;
  moods?: string[];
  priceLevel?: number;
  lat?: number;
  lng?: number;
  limit?: number;
}

/**
 * One `get_deck_for_user` page. `p_offset` stays at 0 by design — the RPC
 * excludes already-swiped places, so the caller deduplicates batches in
 * memory instead of paging with offsets (which would skip cards after
 * swiping, see lib/deckQueue.ts).
 */
export async function fetchDeckPage(args: DeckArgs, hardLimit?: number): Promise<Place[]> {
  const { data, error } = await supabase.rpc('get_deck_for_user', {
    p_user_id: args.userId,
    // Undefined (not null) — the generated Args type is `?: string`, and the
    // RPC defaults to NULL when omitted.
    p_city: args.city ?? undefined,
    p_moods: args.moods ?? undefined,
    p_price_level: args.priceLevel ?? undefined,
    p_lat: args.lat ?? undefined,
    p_lng: args.lng ?? undefined,
    p_limit: args.limit ?? hardLimit ?? DECK_PAGE_SIZE,
    p_offset: 0,
  });

  if (error) throw error;
  return (data ?? []) as Place[];
}

/**
 * The first active Discover deck page — places the current user hasn't
 * swiped on yet, with optional city/mood/budget filters and GPS coords.
 * Subsequent pages are fetched (offset 0) and deduplicated by the deck UI.
 */
export function useDeck(params: DeckParams) {
  return useQuery({
    queryKey: deckKeys.filtered(
      params.userId,
      params.city,
      params.moods,
      params.priceLevel,
      params.lat,
      params.lng,
    ),
    queryFn: async () => {
      if (!params.userId) return [];
      try {
        return await fetchDeckPage({ ...params, userId: params.userId });
      } catch (e) {
        logger.error('[useDeck] fetch failed', e);
        throw e;
      }
    },
    staleTime: 60_000,
    enabled: !!params.userId,
  });
}
