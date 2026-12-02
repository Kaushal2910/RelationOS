import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { SwipeableCard } from './SwipeableCard';
import { PlaceCardBody } from './PlaceCard';
import { PlaceCardSkeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { GestureHint } from './GestureHint';
import { useSessionStore } from '../../stores/session';
import { useDataScope } from '../../lib/dataScope';
import { useDeck, fetchDeckPage } from '../../lib/queries/useDeck';
import { useDiscoveryStore } from '../../stores/discovery';
import { appendDeckBatch, PREFETCH_THRESHOLD } from '../../lib/deckQueue';
import { recordSwipe } from '../../lib/swipes';
import type { Place } from '../../types/place';
import type { SwipeDecision } from '../../lib/database.types';

/**
 * Full Discover swipe deck. Queries the first deck page, renders a 3-card
 * stack (active draggable card + 2 static behind-cards for depth), advances
 * locally on each swipe, and records decisions through the `record_swipe`
 * RPC.
 *
 * Offset-shift-proof batching (PR 1.2): because `get_deck_for_user` excludes
 * already-swiped places server-side, prefetching with a plain offset would
 * skip cards. Subsequent batches are always fetched with `p_offset = 0` and
 * deduplicated against the queued ids in memory (lib/deckQueue.ts). The deck
 * is NOT invalidated on every swipe.
 *
 * There are no visible Like/Pass buttons — the swipe gesture IS the UI. A
 * `GestureHint` overlay auto-plays right/left swipe demos for new users and
 * dismisses itself on the first interaction.
 */
export function DeckStack() {
  const router = useRouter();
  const userId = useSessionStore((s) => s.session?.user.id);
  const filters = useDiscoveryStore((s) => s.filters);
  const gps = useDiscoveryStore((s) => s.gps);
  const offerMatch = useDiscoveryStore((s) => s.offerMatch);
  const scope = useDataScope();

  const {
    data: firstPage,
    isLoading,
    isError,
    refetch,
  } = useDeck({
    userId,
    city: filters.city,
    moods: filters.moods,
    priceLevel: filters.priceLevel,
    lat: gps?.lat,
    lng: gps?.lng,
  });

  // Queue state: first page from the query + dedup-appended prefetch batches,
  // with swiped places (successful RPC calls) filtered out by index math.
  const [extra, setExtra] = useState<Place[]>([]);
  const [swipedIds, setSwipedIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  // Swipe counter — bumps on every swipe so the active card remounts fresh
  // (its shared translate value resets to 0).
  const [swipeCount, setSwipeCount] = useState(0);
  // Gesture tutorial overlay — hides forever once the user starts swiping.
  const [showHint, setShowHint] = useState(true);

  const swipedSet = useMemo(() => new Set(swipedIds), [swipedIds]);
  const queue = useMemo(
    () => appendDeckBatch(firstPage ?? [], extra, swipedSet),
    [firstPage, extra, swipedSet],
  );

  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  // Deduct Top Inset + Header (≈64px) + Tabs (49px) + bottom padding (32px).
  const maxAvailableHeight = screenHeight - insets.top - insets.bottom - 145;
  const maxAvailableWidth = screenWidth - 32;

  let cardHeight = maxAvailableWidth * (4 / 3);
  let cardWidth = maxAvailableWidth;

  if (cardHeight > maxAvailableHeight) {
    cardHeight = maxAvailableHeight;
    cardWidth = cardHeight * (3 / 4);
  }

  const getCard = (offset: number): Place | null => queue[currentIndex + offset] ?? null;

  // Backdrop prefetch — one in-flight request, stops after a fully-empty page
  // (the deck is finite and the RPC has no deeper pages to offer).
  const prefetchInFlight = useRef(false);
  const deckExhausted = useRef(false);
  const resetQueue = useCallback(() => {
    setCurrentIndex(0);
    setExtra([]);
    setSwipedIds([]);
    deckExhausted.current = false;
  }, []);

  const maybePrefetch = useCallback(
    (_firstVisible: number) => {
      if (!userId || prefetchInFlight.current || deckExhausted.current) return;
      prefetchInFlight.current = true;
      fetchDeckPage({
        userId,
        city: filters.city,
        moods: filters.moods,
        priceLevel: filters.priceLevel,
        lat: gps?.lat,
        lng: gps?.lng,
      })
        .then((batch) => {
          deckExhausted.current = batch.length === 0;
          setExtra((prev) => appendDeckBatch(prev, batch, swipedSet));
        })
        .catch(() => {
          // Best-effort: the caught-up state's refresh button is the retry.
        })
        .finally(() => {
          prefetchInFlight.current = false;
        });
    },
    [userId, filters.city, filters.moods, filters.priceLevel, gps?.lat, gps?.lng, swipedSet],
  );

  const advanceDeck = useCallback(() => {
    setCurrentIndex((prev) => {
      const next = prev + 1;
      // Prefetch when the user is close to the end of the local queue.
      if (queue.length - next <= PREFETCH_THRESHOLD) maybePrefetch(next);
      return next;
    });
    setSwipeCount((c) => c + 1);
  }, [queue.length, maybePrefetch]);

  // Optimistic lock: one swipe at a time.
  const swipeInFlight = useRef(false);

  const handleSwipe = useCallback(
    (decision: SwipeDecision) => {
      const place = queue[currentIndex];
      if (!place || !userId || swipeInFlight.current) return;
      swipeInFlight.current = true;

      setShowHint(false);
      advanceDeck();

      recordSwipe(userId, place.id, decision)
        .then((result) => {
          setSwipedIds((prev) => [...prev, place.id]);
          // Mutual match from 0022's RPC branch: celebrate ONCE here — the
          // wishlist Realtime INSERT for the same place_id hits
          // offerMatch() afterwards and is deduplicated by the store.
          if (result.matched && scope.coupleId) {
            offerMatch({ place, coupleId: scope.coupleId });
          }
        })
        .catch(() => {
          Alert.alert('Could not save swipe', 'Check your connection and try again.');
        })
        .finally(() => {
          swipeInFlight.current = false;
        });
    },
    [queue, currentIndex, userId, advanceDeck, scope.coupleId, offerMatch],
  );

  // ── 4 states ──────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center px-base" style={styles.stackContainer}>
        <View
          style={[styles.cardSlot, { width: cardWidth, height: cardHeight, alignSelf: 'center' }]}
        >
          <PlaceCardSkeleton />
        </View>
      </View>
    );
  }

  if (isError) {
    return (
      <View className="flex-1">
        <ErrorState onRetry={() => refetch()} />
      </View>
    );
  }

  const active = getCard(0);

  if (!active) {
    return (
      <View className="flex-1">
        <EmptyState
          title={
            queue.length === 0 && (firstPage ?? []).length === 0
              ? 'No spots available'
              : "You're all caught up! 💞"
          }
          subtitle={
            queue.length === 0 && (firstPage ?? []).length === 0
              ? "Check back soon — we're always adding new places 💞"
              : 'You swiped everything on your deck. New spots will drop in — check back later.'
          }
          actionLabel="Refresh deck"
          onAction={() => {
            refetch().then(() => resetQueue());
          }}
        />
      </View>
    );
  }

  const next1 = getCard(1);
  const next2 = getCard(2);

  return (
    <View className="flex-1 px-base" style={styles.stackContainer}>
      {/* Card slots — absolute positioned, z-indexed bottom-up */}
      <View style={styles.cardSlot}>
        {/* Next card 2 (bottom) */}
        {next2 ? (
          <Animated.View
            style={[styles.behindCard, styles.bgCard2, { zIndex: 10 }]}
            pointerEvents="none"
          >
            <PlaceCardBody place={next2} />
          </Animated.View>
        ) : null}

        {/* Next card 1 (middle) */}
        {next1 ? (
          <Animated.View
            style={[styles.behindCard, styles.bgCard1, { zIndex: 20 }]}
            pointerEvents="none"
          >
            <PlaceCardBody place={next1} />
          </Animated.View>
        ) : null}

        {/* Active top card — keyed by swipeCount so it remounts fresh after each
            swipe (resets the gesture's shared translate value to 0). */}
        <Animated.View style={[styles.activeCard, { zIndex: 30 }]}>
          <SwipeableCard
            key={`${active.id}-${swipeCount}`}
            place={active}
            onSwipe={handleSwipe}
            onInteract={() => setShowHint(false)}
            onInfoPress={() => router.push(`/(tabs)/place-detail/${active.id}` as never)}
          />
        </Animated.View>

        {/* Gesture tutorial — auto-plays over the card, dismisses on first touch */}
        {showHint ? (
          <GestureHint
            travel={Math.round(cardWidth * 0.42)}
            onFinished={() => setShowHint(false)}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stackContainer: {
    justifyContent: 'center',
  },
  cardSlot: {
    width: '100%',
    aspectRatio: 3 / 4,
    maxHeight: '75%',
  },
  activeCard: {
    ...StyleSheet.absoluteFill,
  },
  behindCard: {
    ...StyleSheet.absoluteFill,
  },
  bgCard1: {
    transform: [{ scale: 0.95 }, { translateY: 12 }],
  },
  bgCard2: {
    transform: [{ scale: 0.9 }, { translateY: 24 }],
  },
});
