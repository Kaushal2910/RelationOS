import { useCallback, useRef, useState } from 'react';
import { Alert, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, withSpring, useSharedValue } from 'react-native-reanimated';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { SwipeableCard } from './SwipeableCard';
import { PlaceCardBody } from './PlaceCard';
import { PlaceCardSkeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { GestureHint } from './GestureHint';
import { useTheme } from '../../theme/useTheme';
import { useSessionStore } from '../../stores/session';
import { useDeck, deckKeys } from '../../lib/queries/useDeck';
import { useDiscoveryStore } from '../../stores/discovery';
import { recordSwipe } from '../../lib/swipes';
import type { Place } from '../../types/place';
import type { SwipeDecision } from '../../lib/database.types';

/**
 * Full Discover swipe deck. Queries the deck, renders a 3-card stack (active
 * draggable card + 2 static behind-cards for depth), cycles through the queue
 * on each swipe, and records each decision to Supabase.
 *
 * There are no visible Like/Pass buttons — the swipe gesture IS the UI. A
 * `GestureHint` overlay auto-plays right/left swipe demos for new users and
 * dismisses itself on the first interaction.
 */
export function DeckStack() {
  const { tokens } = useTheme();
  const qc = useQueryClient();
  const router = useRouter();
  const userId = useSessionStore((s) => s.session?.user.id);
  const filters = useDiscoveryStore((s) => s.filters);

  const { data: places, isLoading, isError, refetch } = useDeck({
    userId,
    city: filters.city,
    moods: filters.moods,
    priceLevel: filters.priceLevel,
  });

  // Index into the deck array. Loops back to 0 when exhausted so the
  // small seed deck (5 places) cycles for testing.
  const [currentIndex, setCurrentIndex] = useState(0);
  // Swipe counter — bumps on every swipe so the active card remounts fresh
  // (its shared translate value resets to 0). Without this, when the deck
  // cycles back to a place we already saw, React reuses the component and
  // the card stays stuck off-screen.
  const [swipeCount, setSwipeCount] = useState(0);
  // Gesture tutorial overlay — hides forever once the user starts swiping.
  const [showHint, setShowHint] = useState(true);

  const safePlaces = places ?? [];
  const count = safePlaces.length;

  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  // Deduct Top Inset + Header (≈64px) + Tabs (49px) + bottom padding (32px).
  // (No Like/Pass button row anymore — the swipe gesture replaced it.)
  const maxAvailableHeight = screenHeight - insets.top - insets.bottom - 145;
  const maxAvailableWidth = screenWidth - 32; // px-base on each side

  let cardHeight = maxAvailableWidth * (4 / 3);
  let cardWidth = maxAvailableWidth;

  if (cardHeight > maxAvailableHeight) {
    cardHeight = maxAvailableHeight;
    cardWidth = cardHeight * (3 / 4);
  }

  // Background card animated values (springs background cards to new positions
  // when the index changes).
  const bg1Scale = useSharedValue(0.95);
  const bg1TranslateY = useSharedValue(12);
  const bg2Scale = useSharedValue(0.90);
  const bg2TranslateY = useSharedValue(24);

  const bg1AnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: bg1Scale.value }, { translateY: bg1TranslateY.value }],
  }));
  const bg2AnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: bg2Scale.value }, { translateY: bg2TranslateY.value }],
  }));

  // Wrap index so deck cycles. getCard(i) returns the place at that position
  // (mod length) or null if deck is empty.
  const getCard = (offset: number): Place | null => {
    if (count === 0) return null;
    return safePlaces[(currentIndex + offset) % count];
  };

  const advanceDeck = useCallback(() => {
    setCurrentIndex((prev) => (prev + 1) % count);
    setSwipeCount((c) => c + 1);
    // Reset background shared values back to their resting positions after the swap.
    bg1Scale.value = 0.95;
    bg1TranslateY.value = 12;
    bg2Scale.value = 0.90;
    bg2TranslateY.value = 24;
  }, [count, bg1Scale, bg1TranslateY, bg2Scale, bg2TranslateY]);

  // Optimistic lock: one swipe at a time. Prevents double-swipes from firing
  // twice when the user flicks fast (the card remounts on advance).
  const swipeInFlight = useRef(false);

  const handleSwipe = useCallback(
    (decision: SwipeDecision) => {
      const place = safePlaces[currentIndex];
      if (!place || !userId || swipeInFlight.current) return;
      swipeInFlight.current = true;

      // The user has proven they know the gesture — drop the tutorial for good.
      setShowHint(false);

      // Optimistic UI: advance the deck instantly, record the swipe in the
      // background. On failure the deck refetches — the unswiped place comes
      // back — and the user gets an alert instead of a dead tap.
      advanceDeck();

      recordSwipe(userId, place.id, decision)
        .then(() => {
          qc.invalidateQueries({
            queryKey: deckKeys.filtered(userId, filters.city, filters.moods, filters.priceLevel),
          });
        })
        .catch(() => {
          qc.invalidateQueries({
            queryKey: deckKeys.filtered(userId, filters.city, filters.moods, filters.priceLevel),
          });
          Alert.alert('Could not save swipe', 'Check your connection and try again.');
        })
        .finally(() => {
          swipeInFlight.current = false;
        });
    },
    [currentIndex, safePlaces, userId, qc, filters, advanceDeck]
  );

  // ── 4 states ──────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center px-base" style={styles.stackContainer}>
        <View style={[styles.cardSlot, { width: cardWidth, height: cardHeight, alignSelf: 'center' }]}>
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

  if (safePlaces.length === 0) {
    return (
      <View className="flex-1">
        <EmptyState
          title="No spots available"
          subtitle="Check back soon — we're always adding new places 💞"
          actionLabel="Refresh"
          onAction={() => {
            setCurrentIndex(0);
            refetch();
          }}
        />
      </View>
    );
  }

  const active = getCard(0);
  const next1 = getCard(1);
  const next2 = getCard(2);

  // Defensive — if active is null, deck was empty (already caught above).
  if (!active) {
    return (
      <View className="flex-1">
        <EmptyState
          title="No spots available"
          subtitle="Check back soon 💞"
          actionLabel="Refresh"
          onAction={() => refetch()}
        />
      </View>
    );
  }

  return (
    <View className="flex-1 px-base" style={styles.stackContainer}>
      {/* Card slots — absolute positioned, z-indexed bottom-up */}
      <View style={styles.cardSlot}>
        {/* Next card 2 (bottom) */}
        {next2 ? (
          <Animated.View
            style={[styles.behindCard, bg2AnimStyle, { zIndex: 10 }]}
            pointerEvents="none"
          >
            <PlaceCardBody place={next2} />
          </Animated.View>
        ) : null}

        {/* Next card 1 (middle) */}
        {next1 ? (
          <Animated.View
            style={[styles.behindCard, bg1AnimStyle, { zIndex: 20 }]}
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
          <GestureHint travel={Math.round(cardWidth * 0.42)} onFinished={() => setShowHint(false)} />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stackContainer: {
    // Centers the card stack vertically; padding-bottom comes from the parent.
    justifyContent: 'center',
  },
  cardSlot: {
    width: '100%',
    // 3:4 aspect ratio card — height is 4/3 of the available width minus padding.
    // The stack container fills the horizontal space, so we use aspectRatio.
    aspectRatio: 3 / 4,
    maxHeight: '75%',
  },
  activeCard: {
    ...StyleSheet.absoluteFill,
  },
  behindCard: {
    ...StyleSheet.absoluteFill,
  },
});
