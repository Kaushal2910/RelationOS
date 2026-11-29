import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DeckStack } from '../../components/discovery/DeckStack';
import { MatchOverlay } from '../../components/discovery/MatchOverlay';
import { useSessionStore } from '../../stores/session';
import { useProfile } from '../../lib/queries/useProfile';
import { useDiscoveryStore } from '../../stores/discovery';
import { supabase } from '../../lib/supabase';
import type { Place } from '../../types/place';

/**
 * Discover screen. Swipe deck with 1-card-at-a-time drag, like/pass, and
 * 3-card stack depth. An auto-playing gesture hint teaches new users how to
 * swipe (the deck itself has no visible buttons — the gesture is the UI).
 * Subscribes to wishlist Realtime so we detect mutual matches and show the
 * MatchOverlay.
 */
export default function DiscoverScreen() {
  const insets = useSafeAreaInsets();
  const userId = useSessionStore((s) => s.session?.user.id);
  const { data: profile } = useProfile(userId);
  const coupleId = profile?.couple_id;
  const setPendingMatch = useDiscoveryStore((s) => s.setPendingMatch);

  // Realtime: listen for new wishlist rows → show match overlay.
  useEffect(() => {
    if (!coupleId) return;

    const channel = supabase
      .channel(`match-alerts-${coupleId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'wishlist',
          filter: `couple_id=eq.${coupleId}`,
        },
        (payload) => {
          // Personal like rows (couple_id null, migration 0015) are not
          // matches — only celebrate genuine mutual matches.
          const newRow = payload.new as { place_id: string; couple_id: string | null };
          if (!newRow.couple_id) return;

          const placeId = newRow.place_id;
          supabase
            .from('places')
            .select('*')
            .eq('id', placeId)
            .single()
            .then(({ data: place }) => {
              if (place) {
                setPendingMatch({ place: place as Place, coupleId: coupleId as string });
              }
            });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [coupleId, setPendingMatch]);

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-base pb-sm pt-sm">
        <View>
          <Text className="font-inter-bold text-h1 text-text">Discover</Text>
          <Text className="font-inter text-caption text-text-muted">
            Swipe to find your next date spot
          </Text>
        </View>
      </View>

      {/* Deck */}
      <DeckStack />

      {/* Match celebration overlay */}
      <MatchOverlay />
    </View>
  );
}
