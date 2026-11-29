import { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ActivityIndicator,
  Image,
  Alert,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { User, Camera, ArrowLeft, Check } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '../../theme/useTheme';
import { useSessionStore } from '../../stores/session';
import { useProfile, useUpdateProfile } from '../../lib/queries/useProfile';
import { uploadAvatar } from '../../lib/storage';
import { resizeIfNeeded } from '../../lib/imageResize';
import { supabase } from '../../lib/supabase';
import { ENV } from '../../lib/env';
import { logger } from '../../lib/logger';

/**
 * Edit Profile Screen (P6/P1).
 * Features display name + city updating and profile picture uploads via expo-image-picker.
 */
export default function EditProfileScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { tokens } = useTheme();

  const userId = useSessionStore((s) => s.session?.user.id);
  const { data: profile } = useProfile(userId);
  const updateProfile = useUpdateProfile(userId);

  // Draft-over-derived form state: fields read from the loaded profile until the
  // user edits them, so no setState-in-effect prefill is needed.
  const [draft, setDraft] = useState<{ displayName?: string; city?: string }>({});
  const displayName = draft.displayName ?? profile?.display_name ?? '';
  const city = draft.city ?? profile?.city ?? 'Pune';
  const setDisplayName = (value: string) => setDraft((d) => ({ ...d, displayName: value }));
  const setCity = (value: string) => setDraft((d) => ({ ...d, city: value }));
  // The avatar is never edited locally — it only changes when a new upload
  // resolves into the profile query, so it is derived rather than stored.
  const avatarUrl = profile?.avatar_url ?? null;
  const [localPhotoUri, setLocalPhotoUri] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const handlePickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });

    if (!result.canceled && result.assets && result.assets[0]) {
      setLocalPhotoUri(result.assets[0].uri);
    }
  };

  const handleSave = async () => {
    if (!displayName.trim()) {
      Alert.alert('Validation Error', 'Display name cannot be empty.');
      return;
    }

    setUploading(true);
    try {
      let finalAvatarUrl = avatarUrl;

      // Compute the current avatar's object path first (removed only AFTER the
      // profile update succeeds — deleting it early would leave the profile
      // pointing at a dead URL if the update fails).
      let oldAvatarPath: string | null = null;
      if (avatarUrl) {
        const marker = `${ENV.EXPO_PUBLIC_SUPABASE_URL}/storage/v1/object/public/avatars/`;
        const idx = avatarUrl.indexOf(marker);
        if (idx !== -1 && userId) {
          const p = avatarUrl.slice(idx + marker.length);
          if (p.startsWith(userId)) oldAvatarPath = p;
        }
      }

      // If a new local photo is selected, upload it (downscaled to <=800px
      // for avatars — cost hardening; old avatar files are removed best-effort
      // so avatar churn doesn't orphan files in the public bucket).
      if (localPhotoUri && userId) {
        const resizedUri = await resizeIfNeeded(localPhotoUri, { maxDim: 800 });
        const name = localPhotoUri.split('/').pop() || 'avatar.jpg';
        finalAvatarUrl = await uploadAvatar(userId, {
          uri: resizedUri,
          name,
          type: 'image/jpeg',
        });
      }

      await new Promise<void>((resolve, reject) => {
        updateProfile.mutate(
          {
            displayName: displayName.trim(),
            city: city.trim(),
            avatarUrl: finalAvatarUrl || undefined,
          },
          {
            onSuccess: () => resolve(),
            onError: (err) => reject(err),
          },
        );
      });

      // The profile now references the new avatar — safe to remove the old one.
      if (oldAvatarPath) {
        await supabase.storage
          .from('avatars')
          .remove([oldAvatarPath])
          .catch(() => {});
      }

      router.back();
    } catch (err: any) {
      logger.error('[edit-profile] Failed', err);
      Alert.alert('Error', err?.message || 'Failed to save changes');
    } finally {
      setUploading(false);
    }
  };

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border bg-surface px-base py-sm">
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          className="h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-90"
        >
          <ArrowLeft size={22} color={tokens.text} />
        </Pressable>
        <Text className="font-inter-bold text-h2 text-text">Edit Profile</Text>
        <Pressable
          onPress={handleSave}
          disabled={uploading}
          accessibilityRole="button"
          accessibilityLabel="Save profile"
          className="h-11 w-11 items-center justify-center rounded-full bg-primary-soft transition-transform active:scale-90"
        >
          {uploading ? (
            <ActivityIndicator size="small" color={tokens.primary} />
          ) : (
            <Check size={22} color={tokens.primary} />
          )}
        </Pressable>
      </View>

      <ScrollView
        className="flex-1 px-base"
        contentContainerStyle={{ paddingTop: 32, paddingBottom: insets.bottom + 40 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Avatar Select */}
        <View className="mb-xl items-center">
          <Pressable
            onPress={handlePickImage}
            className="active:scale-98 relative transition-transform duration-100"
          >
            <View className="h-28 w-28 items-center justify-center overflow-hidden rounded-full border-4 border-white bg-surface-alt shadow-md">
              {localPhotoUri ? (
                <Image source={{ uri: localPhotoUri }} className="h-full w-full object-cover" />
              ) : avatarUrl ? (
                <Image source={{ uri: avatarUrl }} className="h-full w-full object-cover" />
              ) : (
                <User size={56} color={tokens.textMuted} />
              )}
            </View>
            <View className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-primary shadow-sm">
              <Camera size={16} color="#ffffff" />
            </View>
          </Pressable>
          <Text className="font-inter mt-sm text-caption text-text-subtle">
            Tap to change profile picture
          </Text>
        </View>

        {/* Inputs */}
        <View className="gap-md">
          <View>
            <Text className="mb-xxs font-inter-semibold text-caption text-text-muted">
              Display Name
            </Text>
            <TextInput
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Your display name"
              placeholderTextColor={tokens.textSubtle}
              className="font-inter h-[52px] w-full rounded-xl border border-border bg-surface px-base text-body text-text shadow-sm focus:border-primary"
              maxLength={50}
            />
          </View>

          <View>
            <Text className="mb-xxs font-inter-semibold text-caption text-text-muted">City</Text>
            <TextInput
              value={city}
              onChangeText={setCity}
              placeholder="e.g. Pune"
              placeholderTextColor={tokens.textSubtle}
              className="font-inter h-[52px] w-full rounded-xl border border-border bg-surface px-base text-body text-text shadow-sm focus:border-primary"
              maxLength={50}
            />
          </View>
        </View>

        <View className="mt-2xl flex-row justify-center">
          <Pressable
            onPress={() => router.back()}
            className="h-12 items-center justify-center rounded-xl border border-border bg-surface-alt px-lg transition-transform duration-100 active:scale-95"
          >
            <Text className="text-button font-inter-semibold text-text">Cancel Changes</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
