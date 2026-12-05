import { useEffect } from 'react';
import { Tabs } from 'expo-router';
import { Home, Compass, Heart, CalendarDays, User } from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/useTheme';
import { PairSummaryOverlay } from '../../components/pairing/PairSummaryOverlay';
import { useSessionStore } from '../../stores/session';
import { useProfile } from '../../lib/queries/useProfile';
import { useDiscoveryStore } from '../../stores/discovery';
import { dailySnapKeys } from '../../lib/queries/useDailySnaps';
import { wishlistKeys } from '../../lib/queries/useWishlist';
import { fetchPlaceById } from '../../lib/queries/usePlaces';
import { supabase } from '../../lib/supabase';
import { purgeCoupleScopes } from '../../lib/coupleCachePurge';
import type { Place } from '../../types/place';

/** Authenticated tab shell. Dashboard is index, Discover is discover.
 *
 * Also owns the couple-scoped Realtime subscriptions (moved out of the
 * discover screen in PR 1.2) so a new wishlist row triggers the MatchOverlay
 * from ANY tab, and daily_snap / calendar_item changes invalidate their
 * TanStack caches live. All subscriptions are filtered by couple_id and
 * dropped on unpair (couple_id flips to null) / unmount. */
export default function TabsLayout() {
  const { tokens } = useTheme();
  const userId = useSessionStore((s) => s.session?.user.id);
  const { data: profile } = useProfile(userId);
  const coupleId = profile?.couple_id ?? undefined;
  const offerMatch = useDiscoveryStore((s) => s.offerMatch);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();

  // Android 15+ draws edge-to-edge, so the tab bar sits UNDER the gesture /
  // navigation bar unless it pads itself. 8pt floor: a device that reports
  // inset 0 (hardware nav keys, some foldables) still keeps labels off the
  // screen edge, and `height` is the TOTAL height so the icons never shift.
  const tabBarBottom = Math.max(insets.bottom, 8);

  // Realtime: wishlist INSERT (mutual match) + daily_snaps / calendar_items
  // cache invalidation. Cleaned up on unpair and unmount.
  useEffect(() => {
    if (!coupleId || !userId) return;

    const channel = supabase
      .channel(`couple-events-${coupleId}`)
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
          // matches — offerMatch is duplicated against the record_swipe
          // branch by place_id so a match never celebrates twice.
          const newRow = payload.new as { place_id: string; couple_id: string | null };
          if (!newRow.couple_id) return;
          fetchPlaceById(newRow.place_id)
            .then((place) => {
              if (place) offerMatch({ place: place as Place, coupleId });
            })
            .catch(() => {
              // Match overlay is best-effort; wishlist still refreshes below.
            });
          queryClient.invalidateQueries({ queryKey: wishlistKeys.forUser(userId) });
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'daily_snaps',
          filter: `couple_id=eq.${coupleId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: dailySnapKeys.byCouple(coupleId, userId) });
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'calendar_items',
          filter: `couple_id=eq.${coupleId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ['calendar', coupleId] });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [coupleId, userId, queryClient, offerMatch]);

  // Hard purge of all couple-scoped caches when unpairing (partner unpair
  // nullifies couple_id live; AuthGate bounces the route, this drops data).
  useEffect(() => {
    if (coupleId) return;
    purgeCoupleScopes(queryClient);
  }, [coupleId, queryClient]);

  return (
    <>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: tokens.primary,
          tabBarInactiveTintColor: tokens.textSubtle,
          tabBarStyle: {
            backgroundColor: tokens.surface,
            borderTopColor: tokens.border,
            height: 56 + tabBarBottom,
            paddingBottom: tabBarBottom,
            paddingTop: 6,
          },
          tabBarLabelStyle: { fontFamily: 'Inter_500Medium', fontSize: 11 },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            tabBarIcon: ({ color, size }) => <Home color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="discover"
          options={{
            title: 'Discover',
            tabBarIcon: ({ color, size }) => <Compass color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="wishlist"
          options={{
            title: 'Wishlist',
            tabBarIcon: ({ color, size }) => <Heart color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="calendar"
          options={{
            title: 'Calendar',
            tabBarIcon: ({ color, size }) => <CalendarDays color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            tabBarIcon: ({ color, size }) => <User color={color} size={size} />,
          }}
        />
        <Tabs.Screen name="place-detail/[id]" options={{ href: null, title: 'Place Detail' }} />
        <Tabs.Screen name="calendar/create-item" options={{ href: null, title: 'Schedule Date' }} />
        <Tabs.Screen name="calendar/edit-item" options={{ href: null, title: 'Edit Plan' }} />
        <Tabs.Screen
          name="calendar/snap-preview"
          options={{ href: null, title: 'Daily Snap Preview' }}
        />
        <Tabs.Screen name="memory/log" options={{ href: null, title: 'Log Memory' }} />
        <Tabs.Screen name="memory/[id]" options={{ href: null, title: 'Memory Detail' }} />
      </Tabs>
      {/* One-shot "common date ideas found" popup after pairing (migration 0015) */}
      <PairSummaryOverlay />
    </>
  );
}
