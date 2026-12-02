import { create } from 'zustand';
import type { Place } from '../types/place';

/**
 * Discovery session state (P3, extended in PR 1.2). Holds:
 * - pendingMatch: set when a mutual match is detected — from EITHER the
 *   `record_swipe` RPC (`matched: true`) or the wishlist Realtime INSERT.
 *   Both paths go through `markMatchCelebrated`, which deduplicates by
 *   `place_id` so a match is never celebrated twice.
 * - filters: city / mood tags / max price_level applied to the deck query.
 * - gps: device coords set only by an explicit "Use my location" tap (cached
 *   in the store so tab switches never refetch or re-prompt for permission).
 */
interface DiscoveryState {
  /** A fresh match waiting to be celebrated (cleared on dismiss). */
  pendingMatch: { place: Place; coupleId: string } | null;

  /** place_ids already celebrated once (local session; never re-tosted). */
  celebratedMatchIds: string[];

  /** Active deck filters (all optional — no filter = all places). */
  filters: {
    city?: string;
    moods?: string[];
    priceLevel?: number;
  };

  /** Optional GPS coords ("Use my location" only; null = city fallback). */
  gps: { lat: number; lng: number } | null;

  /**
   * Set the pending match on this deck swipe / realtime event. Returns false
   * (and no-ops) when the place was already celebrated this session.
   */
  offerMatch: (match: { place: Place; coupleId: string }) => boolean;
  clearMatch: () => void;
  setFilters: (filters: DiscoveryState['filters']) => void;
  resetFilters: () => void;
  setGps: (gps: { lat: number; lng: number } | null) => void;
}

interface OfferableMatch {
  place: Place;
  coupleId: string;
}

export const useDiscoveryStore = create<DiscoveryState>((set, get) => ({
  pendingMatch: null,

  celebratedMatchIds: [],

  filters: {},

  gps: null,

  offerMatch: (match: OfferableMatch) => {
    const { celebratedMatchIds, pendingMatch } = get();
    if (pendingMatch?.place.id === match.place.id) return false;
    if (celebratedMatchIds.includes(match.place.id)) return false;
    set({
      pendingMatch: match,
      celebratedMatchIds: [...celebratedMatchIds, match.place.id].slice(-100),
    });
    return true;
  },

  clearMatch: () => set({ pendingMatch: null }),

  setFilters: (filters) => set({ filters }),

  resetFilters: () => set({ filters: {} }),

  setGps: (gps) => set({ gps }),
}));
