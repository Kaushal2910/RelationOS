import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Heart, X } from 'lucide-react-native';
import { useTheme } from '../../theme/useTheme';

const SWIPE_MS = 800; // time for one direction
const HOLD_MS = 450; // pause at each end of the swipe
const LOOPS = 2; // right→left demo passes before fading out
const FADE_MS = 500;

/** Fade a stamp in as the finger crosses `threshold` toward its side. */
function stampOpacity(x: number, direction: 'like' | 'pass') {
  'worklet';
  const abs = Math.abs(x);
  const min = 10;
  const max = 60;
  if (direction === 'like' && x <= min) return 0;
  if (direction === 'pass' && x >= -min) return 0;
  const t = Math.min(Math.max((abs - min) / (max - min), 0), 1);
  return t;
}

/**
 * Auto-playing gesture tutorial shown on top of the Discover deck for new
 * users. A finger drags right (LIKE) then left (PASS), looping a couple times
 * before fading out. `pointerEvents="none"` so it never blocks the real
 * gesture — DeckStack hides it permanently on the first user interaction.
 */
export function GestureHint({ travel, onFinished }: { travel: number; onFinished: () => void }) {
  const { tokens } = useTheme();

  const fingerX = useSharedValue(-travel); // starts left
  const opacity = useSharedValue(1);

  useEffect(() => {
    // One full cycle: swipe right, hold, swipe left, hold.
    const cycle = withSequence(
      withTiming(travel, { duration: SWIPE_MS, easing: Easing.out(Easing.quad) }),
      withDelay(HOLD_MS, withTiming(travel, { duration: 1 })),
      withTiming(-travel, { duration: SWIPE_MS, easing: Easing.inOut(Easing.quad) }),
      withDelay(HOLD_MS, withTiming(-travel, { duration: 1 })),
    );

    fingerX.value = withRepeat(cycle, LOOPS, false);
    // Fade the whole hint out after the loop completes.
    opacity.value = withDelay(
      LOOPS * (SWIPE_MS * 2 + HOLD_MS * 2),
      withTiming(0, { duration: FADE_MS }, (finished) => {
        if (finished) runOnJS(onFinished)();
      }),
    );

    return () => {
      cancelAnimation(fingerX);
      cancelAnimation(opacity);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const likeStyle = useAnimatedStyle(() => ({
    opacity: stampOpacity(fingerX.value, 'like'),
  }));

  const passStyle = useAnimatedStyle(() => ({
    opacity: stampOpacity(fingerX.value, 'pass'),
  }));

  const fingerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: fingerX.value }],
  }));

  const containerStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, containerStyle]} pointerEvents="none">
      {/* LIKE stamp — top-left */}
      <Animated.View style={[styles.stamp, styles.likeStamp, likeStyle]}>
        <View style={[styles.stampChip, { borderColor: tokens.like }]}>
          <Heart size={14} color={tokens.like} fill={tokens.like} />
          <Text style={[styles.stampText, { color: tokens.like }]}>LIKE</Text>
        </View>
      </Animated.View>

      {/* PASS stamp — top-right */}
      <Animated.View style={[styles.stamp, styles.passStamp, passStyle]}>
        <View style={[styles.stampChip, { borderColor: tokens.pass }]}>
          <X size={14} color={tokens.pass} strokeWidth={3} />
          <Text style={[styles.stampText, { color: tokens.pass }]}>PASS</Text>
        </View>
      </Animated.View>

      {/* Dragging finger */}
      <Animated.View style={[styles.fingerWrap, fingerStyle]}>
        <View
          style={[styles.finger, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
        >
          <Text style={styles.fingerEmoji}>👆</Text>
        </View>
      </Animated.View>

      {/* Direction caption */}
      <View style={styles.captionWrap}>
        <View style={[styles.caption, { backgroundColor: tokens.overlay }]}>
          <Text style={[styles.captionText, { color: '#FFFFFF' }]}>
            Swipe right to like · left to pass
          </Text>
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stamp: {
    position: 'absolute',
    top: 28,
    zIndex: 5,
  },
  likeStamp: {
    left: 24,
    transform: [{ rotate: '-8deg' }],
  },
  passStamp: {
    right: 24,
    transform: [{ rotate: '8deg' }],
  },
  stampChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 2,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  stampText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    letterSpacing: 1,
  },
  fingerWrap: {
    position: 'absolute',
    top: '38%',
    alignSelf: 'center',
    zIndex: 10,
  },
  finger: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  fingerEmoji: {
    fontSize: 26,
  },
  captionWrap: {
    position: 'absolute',
    bottom: 14,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 5,
  },
  caption: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  captionText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },
});
