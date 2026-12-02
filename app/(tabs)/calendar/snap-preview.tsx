import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, Alert, Animated } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { TextField } from '../../../components/ui/TextField';
import { Button } from '../../../components/ui/Button';
import { useSendDailySnap, validateSnapImage } from '../../../lib/queries/useDailySnaps';
import { resizeIfNeeded } from '../../../lib/imageResize';
import { useSessionStore } from '../../../stores/session';
import { useProfile } from '../../../lib/queries/useProfile';
import { useTheme } from '../../../theme/useTheme';
import { Eye, Repeat, Check } from 'lucide-react-native';

export default function SnapPreviewScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { tokens } = useTheme();
  const { uri } = useLocalSearchParams<{ uri: string }>();

  const userId = useSessionStore((s) => s.session?.user.id);
  const { data: profile } = useProfile(userId);
  const coupleId = profile?.couple_id ?? undefined;

  const { mutate: sendSnap, isPending } = useSendDailySnap(coupleId);

  const [caption, setCaption] = useState('');
  const [viewMode, setViewMode] = useState<'once' | 'twice'>('once');
  const [showSuccess, setShowSuccess] = useState(false);
  // Lazy state init: created once, safe to read during render.
  const [fadeAnim] = useState(() => new Animated.Value(0));
  const [scaleAnim] = useState(() => new Animated.Value(0.5));
  // Success overlay's delayed back-navigation timer — cleared on unmount so
  // a fast dismiss can't call router.back() from a dead screen (PR 1.2).
  const navigateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (navigateTimer.current) clearTimeout(navigateTimer.current);
    };
  }, []);

  const handleSend = async () => {
    if (!uri || !userId || !coupleId) {
      Alert.alert('Error', 'Missing required photo or pairing session context.');
      return;
    }

    // Datatype check before hitting the network
    const typeError = validateSnapImage(uri);
    if (typeError) {
      Alert.alert('Invalid Snap', typeError);
      return;
    }

    // Downscale the camera shot to <=1600px before upload (cost hardening).
    const resizedUri = await resizeIfNeeded(uri);

    sendSnap(
      {
        senderId: userId,
        fileUri: resizedUri,
        caption: caption.trim() || null,
        viewMode,
      },
      {
        onSuccess: () => {
          // Trigger success haptic feedback
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

          setShowSuccess(true);
          Animated.parallel([
            Animated.timing(fadeAnim, {
              toValue: 1,
              duration: 300,
              useNativeDriver: true,
            }),
            Animated.spring(scaleAnim, {
              toValue: 1,
              friction: 5,
              tension: 40,
              useNativeDriver: true,
            }),
          ]).start();

          // Clear any prior timer before scheduling the delayed bounce-back.
          navigateTimer.current = setTimeout(() => {
            Animated.timing(fadeAnim, {
              toValue: 0,
              duration: 250,
              useNativeDriver: true,
            }).start(() => {
              navigateTimer.current = null;
              router.back();
            });
          }, 1500);
        },
        onError: (err) => {
          Alert.alert('Failed to send snap', err.message);
        },
      },
    );
  };

  if (!uri) {
    return (
      <View
        className="flex-1 items-center justify-center bg-bg p-base"
        style={{ paddingTop: insets.top }}
      >
        <Text className="font-inter-bold text-h2 text-text">No Image Captured</Text>
        <View className="mt-base w-full">
          <Button label="Go Back" onPress={() => router.back()} />
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border px-base pb-sm pt-sm">
        <Text className="font-inter-bold text-h2 text-text">Daily Snap 📸</Text>
        <Pressable onPress={() => router.back()} accessibilityRole="button">
          <Text className="font-inter text-body text-primary">Retake</Text>
        </Pressable>
      </View>

      <ScrollView
        className="flex-1 px-base"
        contentContainerStyle={{ paddingBottom: insets.bottom + 40, paddingTop: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Preview Frame */}
        <View className="relative mb-base aspect-[4/5] w-full overflow-hidden rounded-2xl border border-border bg-surface-alt shadow-sm">
          <Image source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
          <View className="absolute bottom-base left-base right-base rounded-xl bg-black/60 p-sm">
            <Text className="font-inter text-center italic text-white">
              {caption.trim() ? `"${caption}"` : 'Send a romantic moment...'}
            </Text>
          </View>
        </View>

        {/* Caption Field */}
        <TextField
          label="Add a Caption"
          placeholder="e.g. Thinking of you right now... (Max 60 chars)"
          value={caption}
          onChangeText={(val) => setCaption(val.slice(0, 60))}
        />

        {/* View Mode Choice */}
        <Text className="mb-xs font-inter-medium text-label text-text-muted">Viewing Limit</Text>
        <View className="mb-base flex-row gap-base">
          <Pressable
            onPress={() => setViewMode('once')}
            className={[
              'min-h-[52px] flex-1 flex-row items-center justify-center gap-sm rounded-xl border px-base',
              viewMode === 'once' ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
            ].join(' ')}
          >
            <Eye size={18} color={viewMode === 'once' ? tokens.primary : tokens.textMuted} />
            <Text
              className={`font-inter-semibold text-caption ${viewMode === 'once' ? 'text-primary' : 'text-text-muted'}`}
            >
              View Once
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setViewMode('twice')}
            className={[
              'min-h-[52px] flex-1 flex-row items-center justify-center gap-sm rounded-xl border px-base',
              viewMode === 'twice' ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
            ].join(' ')}
          >
            <Repeat size={18} color={viewMode === 'twice' ? tokens.primary : tokens.textMuted} />
            <Text
              className={`font-inter-semibold text-caption ${viewMode === 'twice' ? 'text-primary' : 'text-text-muted'}`}
            >
              View Twice
            </Text>
          </Pressable>
        </View>

        <View className="mt-base">
          <Button label="Send Snap" onPress={handleSend} loading={isPending} />
        </View>
      </ScrollView>

      {showSuccess && (
        <Animated.View
          style={{ opacity: fadeAnim }}
          className="absolute inset-0 z-50 items-center justify-center bg-black/80 p-base"
        >
          <Animated.View
            style={{ transform: [{ scale: scaleAnim }] }}
            className="items-center justify-center rounded-2xl border border-border bg-surface p-xl shadow-lg"
          >
            <View className="mb-base h-16 w-16 items-center justify-center rounded-full bg-primary-soft">
              <Check size={32} color={tokens.primary} strokeWidth={3} />
            </View>
            <Text className="text-center font-inter-bold text-h2 text-text">Snap Sent!</Text>
            <Text className="font-inter mt-xs text-center text-body text-text-muted">
              Your partner can now view it
            </Text>
          </Animated.View>
        </Animated.View>
      )}
    </View>
  );
}
