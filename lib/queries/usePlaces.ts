import { useQuery } from '@tanstack/react-query';
import { resolveMediaUrl } from '../mediaUrl';
import { supabase } from '../supabase';
import type { Place } from '../../types/place';

export const placesKeys = {
  all: ['places'] as const,
};

async function fetchPlaces(): Promise<Place[]> {
  const { data, error } = await supabase
    .from('places')
    .select('*')
    .eq('is_active', true)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data ?? [];
}

/**
 * One place row by id (fully-resolved cover via the CDN resolver) — used by
 * Realtime match fan-out instead of screens reaching into supabase.from().
 */
export async function fetchPlaceById(id: string): Promise<Place | null> {
  const { data, error } = await supabase.from('places').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const place = data as Place;
  return {
    ...place,
    cover_url: resolveMediaUrl(place.cover_url) ?? place.cover_url,
  };
}

/**
 * P0 "prove the pipe" query: the active places deck.
 * P3 will replace this with the filtered, swipe-excluded deck query
 * (Backend_Schema §10).
 */
export function usePlaces() {
  return useQuery({
    queryKey: placesKeys.all,
    queryFn: fetchPlaces,
    // Places change rarely — cache aggressively to avoid refetching the whole
    // catalog on every search screen visit.
    staleTime: 5 * 60_000,
  });
}
