import { useState } from 'react';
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

          setTimeout(() => {
            Animated.timing(fadeAnim, {
              toValue: 0,
              duration: 250,
              useNativeDriver: true,
            }).start(() => {
              router.back();
            });
          }, 1500);
        },
        onError: (err) => {
          Alert.alert('Failed to send snap', err.message);
        },
      }
    );
  };

  if (!uri) {
    return (
      <View className="flex-1 items-center justify-center p-base bg-bg" style={{ paddingTop: insets.top }}>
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
      <View className="px-base pb-sm pt-sm border-b border-border flex-row justify-between items-center">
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
        <View className="w-full aspect-[4/5] rounded-2xl overflow-hidden bg-surface-alt border border-border shadow-sm mb-base relative">
          <Image source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
          <View className="absolute bottom-base left-base right-base bg-black/60 p-sm rounded-xl">
            <Text className="text-white text-center font-inter italic">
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
        <View className="flex-row gap-base mb-base">
          <Pressable
            onPress={() => setViewMode('once')}
            className={[
              'flex-1 min-h-[52px] rounded-xl border flex-row items-center justify-center gap-sm px-base',
              viewMode === 'once' ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
            ].join(' ')}
          >
            <Eye size={18} color={viewMode === 'once' ? tokens.primary : tokens.textMuted} />
            <Text className={`font-inter-semibold text-caption ${viewMode === 'once' ? 'text-primary' : 'text-text-muted'}`}>
              View Once
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setViewMode('twice')}
            className={[
              'flex-1 min-h-[52px] rounded-xl border flex-row items-center justify-center gap-sm px-base',
              viewMode === 'twice' ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
            ].join(' ')}
          >
            <Repeat size={18} color={viewMode === 'twice' ? tokens.primary : tokens.textMuted} />
            <Text className={`font-inter-semibold text-caption ${viewMode === 'twice' ? 'text-primary' : 'text-text-muted'}`}>
              View Twice
            </Text>
          </Pressable>
        </View>

        <View className="mt-base">
          <Button
            label="Send Snap"
            onPress={handleSend}
            loading={isPending}
          />
        </View>
      </ScrollView>

      {showSuccess && (
        <Animated.View
          style={{ opacity: fadeAnim }}
          className="absolute inset-0 bg-black/80 items-center justify-center z-50 p-base"
        >
          <Animated.View
            style={{ transform: [{ scale: scaleAnim }] }}
            className="bg-surface p-xl rounded-2xl items-center justify-center border border-border shadow-lg"
          >
            <View className="h-16 w-16 bg-primary-soft rounded-full items-center justify-center mb-base">
              <Check size={32} color={tokens.primary} strokeWidth={3} />
            </View>
            <Text className="font-inter-bold text-h2 text-text text-center">Snap Sent!</Text>
            <Text className="font-inter text-body text-text-muted text-center mt-xs">
              Your partner can now view it
            </Text>
          </Animated.View>
        </Animated.View>
      )}
    </View>
  );
}
