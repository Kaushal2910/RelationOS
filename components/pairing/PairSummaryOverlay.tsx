import { useEffect, useState } from 'react';
import { Animated, Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sparkles } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { Button } from '../ui/Button';
import { useTheme } from '../../theme/useTheme';
import { usePairSummaryStore } from '../../stores/pairSummary';

const { width: SCREEN_W } = Dimensions.get('window');

/**
 * One-shot pairing summary popup (migration 0015). After pairing, common
 * likes are auto-matched by `merge_solo_data_on_pair()`; this celebrates ALL
 * of them with a single popup instead of one MatchOverlay per match.
 */
export function PairSummaryOverlay() {
  const router = useRouter();
  const { tokens } = useTheme();
  // Same edge-to-edge treatment as MatchOverlay: keep the action buttons clear
  // of the system bars on Android 15+ and on notched iOS devices.
  const insets = useSafeAreaInsets();
  const visible = usePairSummaryStore((s) => s.visible);
  const commonCount = usePairSummaryStore((s) => s.commonCount);
  const dismiss = usePairSummaryStore((s) => s.dismiss);

  // Lazy state init: created exactly once, and safe to read during render.
  const [scale] = useState(() => new Animated.Value(0.9));
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!visible) return;

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, tension: 100, friction: 8 }),
      Animated.timing(opacity, { toValue: 1, duration: 250, useNativeDriver: true }),
    ]).start();
  }, [visible, scale, opacity]);

  if (!visible) return null;

  const close = () => {
    Animated.timing(opacity, { toValue: 0, duration: 150, useNativeDriver: true }).start(() =>
      dismiss(),
    );
  };

  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        styles.backdrop,
        {
          opacity,
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 16,
          paddingHorizontal: 16,
        },
      ]}
    >
      <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" />
      <Animated.View
        style={[styles.card, { transform: [{ scale }], backgroundColor: tokens.surface }]}
      >
        <View style={[styles.iconRing, { backgroundColor: tokens.warning + '22' }]}>
          <Sparkles size={32} color={tokens.warning} />
        </View>

        <Text style={[styles.title, { color: tokens.text }]}>
          {commonCount > 1 ? 'Many common date ideas found!' : 'A common date idea found!'}
        </Text>
        <Text style={[styles.subtitle, { color: tokens.textMuted }]}>
          {commonCount > 1
            ? `${commonCount} places you both liked are now glowing in your Wishlist ✨`
            : '1 place you both liked is now glowing in your Wishlist ✨'}
        </Text>

        <View style={styles.actions}>
          <Button
            label="View Wishlist"
            onPress={() => {
              close();
              router.push('/(tabs)/wishlist' as never);
            }}
          />
          <View style={{ height: 8 }} />
          <Button label="Nice!" variant="ghost" onPress={close} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 100,
  },
  card: {
    width: SCREEN_W - 64,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
  },
  iconRing: {
    height: 64,
    width: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontFamily: 'Fraunces_700Bold',
    fontSize: 22,
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 20,
  },
  actions: {
    width: '100%',
  },
});
