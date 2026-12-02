import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { Sparkles } from 'lucide-react-native';
import type { DailySnapWithUrl } from '../../lib/queries/useDailySnaps';

/**
 * Daily Snap viewer (PR 1.2).
 *
 * Privacy hardening, strictly scoped to this component's lifetime — it is
 * mounted ONLY while a snap is open, so `usePreventScreenCapture` is active
 * for snap viewing and nothing else (never app-wide in the root layout):
 * - Screenshots / screen recording blocked while open (`usePreventScreenCapture`).
 * - Images never hit the on-disk cache (`cachePolicy="none"`), so the
 *   ephemeral photo can't be excavated from the app's caches later.
 * - The signed URL itself expires 60s after list load (see useDailySnaps).
 */
export function SnapViewer({
  snap,
  onClose,
}: {
  snap: DailySnapWithUrl | null;
  onClose: () => void;
}) {
  // Mount-scoped: when this component unmounts the shield deactivates itself.
  usePreventScreenCapture();
  const insets = useSafeAreaInsets();

  return (
    <View className="flex-1 items-center justify-center bg-black p-base">
      {snap?.signedUrl ? (
        <View className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl">
          <Image
            source={{ uri: snap.signedUrl }}
            style={{ width: '100%', height: '100%' }}
            contentFit="cover"
            cachePolicy="none"
            transition={0}
          />
          {snap.caption ? (
            <View className="absolute bottom-base left-base right-base rounded-xl bg-black/60 p-base">
              <Text className="font-inter text-center italic text-white">
                &quot;{snap.caption}&quot;
              </Text>
            </View>
          ) : null}
          <View
            className="absolute right-base top-base flex-row items-center gap-xs rounded-full bg-black/60 px-sm py-xs"
            style={{ top: insets.top + 8 }}
          >
            <Sparkles size={12} color="#ffffff" />
            <Text className="font-inter text-[10px] text-white">
              Ephemeral — view only, no screenshots
            </Text>
          </View>
        </View>
      ) : (
        <ActivityIndicator size="large" color="#ffffff" />
      )}

      <Pressable
        onPress={onClose}
        className="mt-xl rounded-full border border-white/20 bg-white/20 px-xl py-md active:opacity-80"
        style={{ marginBottom: Math.max(insets.bottom, 8) + 16 }}
        accessibilityRole="button"
        accessibilityLabel="Close snap"
      >
        <Text className="font-inter-semibold text-body text-white">Close Snap</Text>
      </Pressable>
    </View>
  );
}
