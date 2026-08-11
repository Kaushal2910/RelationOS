import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Heart } from 'lucide-react-native';
import { useTheme } from '../theme/useTheme';

/**
 * Catch-all 404 (launch readiness, 2026-08-09). Handles unmatched routes on
 * native and produces a real 404 page for the static web export. Root guard
 * in _layout.tsx sends signed-in users to the tabs and guests to /(auth).
 */
export default function NotFoundScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { tokens } = useTheme();

  return (
    <View
      className="flex-1 items-center justify-center bg-bg px-lg"
      style={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}
    >
      <View className="mb-base h-16 w-16 items-center justify-center rounded-pill bg-surface-alt">
        <Heart size={28} color={tokens.primary} />
      </View>
      <Text className="mb-xs text-center font-display text-display text-text">404</Text>
      <Text className="mb-xs text-center font-inter-bold text-h2 text-text">
        This page wandered off
      </Text>
      <Text className="mb-lg max-w-[300px] text-center font-sans text-body text-text-muted">
        The link you followed doesn&apos;t exist — let&apos;s get you back to your moments.
      </Text>
      <Pressable
        onPress={() => router.replace('/' as never)}
        accessibilityRole="button"
        accessibilityLabel="Go home"
        className="min-h-[52px] items-center justify-center rounded-lg bg-primary px-lg active:bg-primary-pressed"
      >
        <Text className="font-inter-semibold text-label text-white">Back home</Text>
      </Pressable>
    </View>
  );
}
