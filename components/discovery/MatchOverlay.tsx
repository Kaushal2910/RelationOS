import { useEffect, useState } from 'react';
import { Animated, Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Heart } from 'lucide-react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Button } from '../ui/Button';
import { useTheme } from '../../theme/useTheme';
import { useDiscoveryStore } from '../../stores/discovery';

const { width: SCREEN_W } = Dimensions.get('window');

/**
 * Full-screen match celebration overlay. Triggered when the discovery store's
 * `pendingMatch` is set (by the Realtime wishlist subscription).
 *
 * Animation: scale-in entrance via RN Animated (one-shot, no gesture).
 * Floating hearts: 3 ♡ icons with staggered up-down loops (pure decoration).
 *
 * Buttons: "View Wishlist" → wishlist tab, "Keep Swiping" → dismiss.
 */
export function MatchOverlay() {
  const router = useRouter();
  const { tokens } = useTheme();
  // Edge-to-edge (Android 15+): the card is centred, but on a short screen the
  // CTA row can still slide under the gesture bar / status bar. Inset padding
  // on the outer container keeps the card fully reachable.
  const insets = useSafeAreaInsets();
  const pendingMatch = useDiscoveryStore((s) => s.pendingMatch);
  const clearMatch = useDiscoveryStore((s) => s.clearMatch);

  // Animated values are created once via lazy state init: they must never be
  // re-created during render, but they are read during render (styles), which is
  // why they are state and not refs.
  const [scale] = useState(() => new Animated.Value(0.9));
  const [opacity] = useState(() => new Animated.Value(0));

  // Floating heart animations (3 staggered loops)
  const [heart1Y] = useState(() => new Animated.Value(0));
  const [heart2Y] = useState(() => new Animated.Value(0));
  const [heart3Y] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!pendingMatch) return;

    // Trigger match celebration haptic
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

    // Entrance spring
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, tension: 100, friction: 8 }),
      Animated.timing(opacity, { toValue: 1, duration: 300, useNativeDriver: true }),
    ]).start();

    // Floating heart loops
    const makeLoop = (val: Animated.Value) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(val, { toValue: -20, duration: 1500, useNativeDriver: true }),
          Animated.timing(val, { toValue: 0, duration: 1500, useNativeDriver: true }),
        ]),
      );

    const loops = [makeLoop(heart1Y), makeLoop(heart2Y), makeLoop(heart3Y)];

    // Stagger the three decorative loops by 500ms so the hearts drift out of
    // phase instead of bobbing in lockstep.
    const staggerTimers = loops.map((loop, i) => setTimeout(() => loop.start(), i * 500));

    return () => {
      staggerTimers.forEach(clearTimeout);
      loops.forEach((loop) => loop.stop());
    };
  }, [pendingMatch, scale, opacity, heart1Y, heart2Y, heart3Y]);

  if (!pendingMatch) return null;

  const { place } = pendingMatch;

  const onViewWishlist = () => {
    clearMatch();
    router.replace('/(tabs)/wishlist' as unknown as Href);
  };

  const onKeepSwiping = () => {
    clearMatch();
  };

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        {
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 16,
          paddingHorizontal: 16,
        },
      ]}
      className="z-50 items-center justify-center"
    >
      {/* Scrim */}
      <Pressable onPress={onKeepSwiping} style={StyleSheet.absoluteFill}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: tokens.overlay }]} />
      </Pressable>

      {/* Floating hearts (decoration) */}
      <Animated.View
        style={[
          styles.floatingHeart,
          { top: '15%', left: '10%', transform: [{ translateY: heart1Y }] },
        ]}
        pointerEvents="none"
      >
        <Heart size={28} color={tokens.primary} fill={tokens.primary} opacity={0.3} />
      </Animated.View>
      <Animated.View
        style={[
          styles.floatingHeart,
          { top: '60%', right: '15%', transform: [{ translateY: heart2Y }] },
        ]}
        pointerEvents="none"
      >
        <Heart size={22} color={tokens.primary} fill={tokens.primary} opacity={0.2} />
      </Animated.View>
      <Animated.View
        style={[
          styles.floatingHeart,
          { bottom: '20%', left: '20%', transform: [{ translateY: heart3Y }] },
        ]}
        pointerEvents="none"
      >
        <Heart size={18} color={tokens.primary} fill={tokens.primary} opacity={0.25} />
      </Animated.View>

      {/* Central match card */}
      <Animated.View
        style={[
          styles.card,
          { backgroundColor: tokens.surface },
          { transform: [{ scale }], opacity },
        ]}
      >
        {/* Place image */}
        <View className="aspect-[16/10] w-full overflow-hidden rounded-t-card">
          {place.cover_url ? (
            <Image
              source={{ uri: place.cover_url }}
              style={{ width: '100%', height: '100%' }}
              contentFit="cover"
              transition={300}
            />
          ) : (
            <View className="h-full w-full bg-surface-alt" />
          )}
        </View>

        {/* Content */}
        <View className="items-center px-base pb-lg pt-base">
          <Text
            className="mb-sm font-display text-display text-primary"
            style={{ fontFamily: 'Fraunces_700Bold' }}
          >
            It&apos;s a Match! 💞
          </Text>
          <Text className="mb-xs font-inter-semibold text-h3 text-text">{place.name}</Text>
          <Text className="mb-lg font-sans text-body capitalize text-text-muted">
            {place.category.replace(/_/g, ' ')}
          </Text>

          <View className="w-full gap-sm">
            <Button label="View Wishlist" onPress={onViewWishlist} />
            <Button label="Keep Swiping" variant="ghost" onPress={onKeepSwiping} />
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: SCREEN_W - 64,
    maxWidth: 360,
    borderRadius: 20,
    overflow: 'hidden',
  },
  floatingHeart: {
    position: 'absolute',
  },
});
