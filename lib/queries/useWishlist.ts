import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import type { Place } from '../../types/place';

export const wishlistKeys = {
  forUser: (userId: string | undefined) => ['wishlist', userId] as const,
};

/**
 * One row of the wishlist feed from the `get_wishlist_for_user` RPC (0015):
 * the union of my personal likes and mutual couple matches. Partner-only
 * likes are deliberately never returned (privacy decision — see STATUS.md).
 */
export interface WishlistItem {
  id: string;
  place_id: string;
  /** True when both partners liked the place (mutual match → UI glow). */
  both_liked: boolean;
  liked_at: string;
  place: Place;
}

async function fetchWishlistForUser(userId: string): Promise<WishlistItem[]> {
  const { data, error } = await supabase.rpc('get_wishlist_for_user', {
    p_user_id: userId,
  });

  if (error) throw error;
  return (data ?? []) as WishlistItem[];
}

/**
 * Remove a place from the user's wishlist entirely: deletes every wishlist
 * row they own for it — their personal like AND (when paired) the couple's
 * mutual-match row. RLS (0015 `wishlist delete own or couple`) scopes the
 * delete to rows the caller can touch, so this can't affect the partner's
 * private likes.
 */
/**
 * Optimistic removal (fast-UI, 2026-08-09): the row disappears from the list
 * instantly; the API call runs in the background. On failure the row is rolled
 * back from the cache and the screen shows an error alert (see Wishlist screen
 * onError). Only the wishlist query for this user is touched on settle.
 */
export function useRemoveWishlistPlace(userId: string | undefined) {
  const queryClient = useQueryClient();
  const key = wishlistKeys.forUser(userId);

  return useMutation({
    mutationFn: async (placeId: string) => {
      const { error } = await supabase
        .from('wishlist')
        .delete()
        .eq('place_id', placeId);
      if (error) throw error;
    },
    onMutate: async (placeId: string) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<WishlistItem[]>(key);
      if (previous) {
        queryClient.setQueryData<WishlistItem[]>(
          key,
          previous.filter((i) => i.place_id !== placeId)
        );
      }
      return { previous };
    },
    onError: (_err, _placeId, context) => {
      // Roll the optimistic removal back so the list matches the server.
      if (context?.previous) {
        queryClient.setQueryData(key, context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

/**
 * The user's wishlist: their own likes plus, when paired, mutual matches
 * flagged with `both_liked`. Solo users see exactly what they liked.
 */
export function useWishlistForUser(userId: string | undefined) {
  return useQuery({
    queryKey: wishlistKeys.forUser(userId),
    queryFn: () => fetchWishlistForUser(userId as string),
    staleTime: 60_000,
    enabled: !!userId,
  });
}
