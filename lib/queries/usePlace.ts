import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { applyScope, type DataScope } from '../dataScope';
import { wishlistKeys } from './useWishlist';
import { resolveMediaUrl } from '../mediaUrl';
import type { Place } from '../../types/place';

export const placeKeys = {
  byId: (id: string | undefined) => ['place', id] as const,
  images: (id: string | undefined) => ['place-images', id] as const,
};

/** Resolve place image/cover URLs through the optional CDN base. */
export function resolvePlaceMedia(place: Place | null): Place | null {
  if (!place) return null;
  return {
    ...place,
    cover_url: resolveMediaUrl(place.cover_url) ?? place.cover_url,
  };
}

/** A single place by id (place-detail screen — no direct supabase calls). */
export function usePlaceById(id: string | undefined) {
  return useQuery({
    queryKey: placeKeys.byId(id),
    queryFn: async (): Promise<Place | null> => {
      if (!id) return null;
      const { data, error } = await supabase.from('places').select('*').eq('id', id).single();
      if (error) throw error;
      return resolvePlaceMedia(data as Place);
    },
    enabled: !!id,
    staleTime: 5 * 60_000,
  });
}

/** All gallery URLs for a place: cover first, then place_images by position. */
export function usePlaceImages(placeId: string | undefined, coverUrl?: string | null) {
  return useQuery({
    queryKey: placeKeys.images(placeId),
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from('place_images')
        .select('url')
        .eq('place_id', placeId as string)
        .order('position', { ascending: true });
      if (error) throw error;
      const urls = (data ?? []).map((img: { url: string }) => resolveMediaUrl(img.url) ?? img.url);
      if (coverUrl && !urls.includes(coverUrl)) urls.unshift(coverUrl);
      return urls;
    },
    enabled: !!placeId,
    staleTime: 5 * 60_000,
  });
}

/**
 * Mark a place "done" on the caller-scoped wishlist (place-detail bottom bar).
 * RLS scoping matches applyScope: shared wishlist when paired, own rows solo.
 */
export function useMarkWishlistDone(scope: DataScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ placeId }: { placeId: string }) => {
      const builder = supabase.from('wishlist').update({ status: 'done' }).eq('place_id', placeId);
      const scoped = scope.coupleId
        ? applyScope(builder, scope)
        : builder.eq('created_by', scope.userId as string);
      const { data, error } = await scoped.select('id');
      if (error) throw error;
      return (data?.length ?? 0) > 0;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: wishlistKeys.forUser(scope.userId) });
    },
  });
}
