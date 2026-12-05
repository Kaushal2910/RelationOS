import { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Alert,
  ActivityIndicator,
  Pressable,
  FlatList,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { ArrowLeft, Lock, Pencil, Plus, Trash2, Flag } from 'lucide-react-native';
import {
  useMemoryById,
  useUpdateMemory,
  useDeleteMemory,
  insertMemoryMedia,
  deleteMemoryMediaRows,
  memoryKeys,
} from '../../../lib/queries/useMemories';
import { usePartnerProfile } from '../../../lib/queries/useProfile';
import { useSubmitReport } from '../../../lib/queries/useModeration';
import { useDataScope } from '../../../lib/dataScope';
import { getSignedMemoryUrls, uploadMemoryPhoto, deleteMemoryPhoto } from '../../../lib/storage';
import { resizeIfNeeded } from '../../../lib/imageResize';
import { Button } from '../../../components/ui/Button';
import { ReportModal } from '../../../components/moderation/ReportModal';
import { useTheme } from '../../../theme/useTheme';

export default function MemoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { tokens } = useTheme();
  const scope = useDataScope();
  const queryClient = useQueryClient();
  const { data: memory, isLoading } = useMemoryById(id);
  const { mutate: updateMemory, isPending: isSharing } = useUpdateMemory(scope);
  const { mutate: deleteMemory } = useDeleteMemory(scope);
  const { data: partner } = usePartnerProfile(scope.userId, scope.coupleId);
  const submitReport = useSubmitReport(scope.userId);
  const [reportOpen, setReportOpen] = useState(false);
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const [addingPhotos, setAddingPhotos] = useState(false);
  const [photoPage, setPhotoPage] = useState(0);
  const { width: windowWidth } = useWindowDimensions();

  // A memory is private when it has no couple_id. Only its creator sees the
  // share control (RLS hides private rows from the partner entirely).
  const isPrivate = !!memory && !memory.couple_id && memory.created_by === scope.userId;
  const canShare = isPrivate && !!scope.coupleId;

  const handleShare = () => {
    if (!memory || !scope.coupleId) return;
    Alert.alert(
      'Share this memory?',
      `${partner?.display_name ?? 'Your partner'} will be able to see this memory and its photos.`,
      [
        { text: 'Keep Private', style: 'cancel' },
        {
          text: 'Share',
          onPress: () =>
            updateMemory(
              { id: memory.id, updates: { couple_id: scope.coupleId } },
              {
                onError: (err) => Alert.alert('Could not share memory', err.message),
              },
            ),
        },
      ],
    );
  };

  const handleAddPhotos = async () => {
    if (!memory) return;
    const remaining = 9 - memory.media.length;
    if (remaining <= 0) {
      Alert.alert('Photo limit reached', 'A memory can hold up to 9 photos.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: remaining,
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.length) return;

    const ownerId = scope.coupleId ?? scope.userId;
    if (!ownerId) {
      Alert.alert('Not signed in', 'Please sign in again to add photos.');
      return;
    }
    setAddingPhotos(true);
    try {
      const startPos = memory.media.length;
      for (let i = 0; i < result.assets.length; i++) {
        const asset = result.assets[i];
        // Downscale to <=1600px before upload (cost hardening) — best-effort.
        const uri = await resizeIfNeeded(asset.uri);
        const name = asset.uri.split('/').pop() || `photo_${Date.now()}.jpg`;
        const path = await uploadMemoryPhoto(ownerId, memory.id, {
          uri,
          name,
          type: 'image/jpeg',
        });
        await insertMemoryMedia({
          memoryId: memory.id,
          url: path,
          position: startPos + i,
        });
      }
      queryClient.invalidateQueries({ queryKey: memoryKeys.byId(memory.id) });
    } catch (err: any) {
      Alert.alert('Could not add photos', err?.message || 'Something went wrong.');
    } finally {
      setAddingPhotos(false);
    }
  };

  const handleDelete = () => {
    if (!memory) return;
    Alert.alert('Delete memory?', 'This memory and its photos will be removed permanently.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteMemory(memory.id, {
            onSuccess: () => {
              // Best-effort cleanup: media rows + storage files. Orphaned
              // storage files are harmless, so failures here are swallowed
              // (then's rejection handler avoids the PromiseLike catch gap).
              deleteMemoryMediaRows(memory.id).catch(() => {});
              memory.media.forEach((m) => deleteMemoryPhoto(m.url).catch(() => {}));
              router.back();
            },
            onError: (err) => Alert.alert('Could not delete memory', err.message),
          });
        },
      },
    ]);
  };

  useEffect(() => {
    if (memory?.media && memory.media.length > 0) {
      getSignedMemoryUrls(memory.media.map((m) => m.url)).then(setUrls);
    }
  }, [memory]);

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-bg">
        <ActivityIndicator size="large" color={tokens.primary} />
      </View>
    );
  }

  if (!memory) {
    return (
      <View className="flex-1 items-center justify-center bg-bg p-base">
        <Text className="font-sans text-body text-text-muted">Memory not found</Text>
        <Button label="Go Back" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-bg">
      <ScrollView
        className="flex-1 bg-bg"
        contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
      >
        {/* Photo carousel — horizontal paging FlatList + "1 / N" indicator
            (the old flex-row squeezed every photo into one screen width). */}
        {memory.media.length > 0 ? (
          <View className="h-64 w-full">
            <FlatList
              data={memory.media}
              horizontal
              pagingEnabled
              keyExtractor={(item) => item.id}
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(event) => {
                const w = event.nativeEvent.layoutMeasurement.width;
                setPhotoPage(
                  Math.min(
                    memory.media.length - 1,
                    Math.max(0, Math.round(event.nativeEvent.contentOffset.x / w)),
                  ),
                );
              }}
              renderItem={({ item }) => (
                <View className="h-full" style={{ width: windowWidth }}>
                  <Image
                    source={{ uri: urls.get(item.url) }}
                    style={{ width: windowWidth, height: '100%' }}
                    contentFit="cover"
                  />
                </View>
              )}
            />
            {memory.media.length > 1 && (
              <View className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/50 px-sm py-0.5">
                <Text className="font-inter text-caption text-white">
                  {photoPage + 1} / {memory.media.length}
                </Text>
              </View>
            )}
          </View>
        ) : (
          <View className="h-16 items-center justify-center bg-surface-alt">
            <Text className="font-sans text-caption text-text-subtle">No Photos</Text>
          </View>
        )}

        <View className="p-base">
          <Text className="font-inter-semibold text-caption uppercase tracking-wider text-primary">
            {memory.memory_date}
          </Text>
          <Text className="mt-xs font-inter-bold text-h1 text-text">
            {memory.title || 'Date Memory'}
          </Text>

          {/* Visibility: private memories can be shared with the partner explicitly */}
          {isPrivate ? (
            <View className="mt-sm flex-row items-center gap-xs self-start rounded-pill border border-border bg-surface-alt px-sm py-xs">
              <Lock size={12} color={tokens.textMuted} />
              <Text className="font-inter-medium text-caption text-text-muted">
                Private — only you
              </Text>
            </View>
          ) : memory.couple_id ? (
            <View className="mt-sm self-start rounded-pill border border-secondary/20 bg-secondary-soft px-sm py-xs">
              <Text className="font-inter-medium text-caption text-secondary">
                Shared with {partner?.display_name?.split(' ')[0] ?? 'your partner'}
              </Text>
            </View>
          ) : null}

          {memory.place && (
            <View className="mt-sm self-start rounded-pill border border-border bg-surface-alt px-sm py-xs">
              <Text className="font-inter-medium text-caption text-text-muted">
                {memory.place.name}
              </Text>
            </View>
          )}
          <Text className="mt-base font-sans text-body leading-relaxed text-text">
            {memory.note}
          </Text>

          {canShare ? (
            <View className="mt-lg">
              <Button
                label={`Share with ${partner?.display_name?.split(' ')[0] ?? 'partner'}`}
                onPress={handleShare}
                loading={isSharing}
                variant="ghost"
              />
            </View>
          ) : null}

          {/* Edit + Add photos (edit opens the log screen in edit mode) */}
          <View className="mt-lg flex-row gap-sm">
            <Button
              label="Edit Memory"
              onPress={() =>
                router.push({
                  pathname: '/(tabs)/memory/log',
                  params: { memory_id: memory.id },
                } as never)
              }
              variant="ghost"
              icon={<Pencil size={16} />}
            />
            <Button
              label="Add Photos"
              onPress={handleAddPhotos}
              loading={addingPhotos}
              variant="ghost"
              icon={<Plus size={16} />}
            />
          </View>
        </View>
      </ScrollView>

      {/* Floating header: back + quick actions */}
      <View
        className="absolute left-0 right-0 top-0 z-10 flex-row items-center justify-between px-base"
        style={{ paddingTop: insets.top + 8 }}
      >
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          className="h-11 w-11 items-center justify-center rounded-full bg-surface/90"
        >
          <ArrowLeft size={22} color={tokens.text} />
        </Pressable>
        <Pressable
          onPress={() => setReportOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Report memory"
          className="h-11 w-11 items-center justify-center rounded-full bg-surface/90"
        >
          <Flag size={20} color={tokens.textMuted} />
        </Pressable>
        <Pressable
          onPress={handleDelete}
          accessibilityRole="button"
          accessibilityLabel="Delete memory"
          className="h-11 w-11 items-center justify-center rounded-full bg-surface/90"
        >
          <Trash2 size={20} color={tokens.pass} />
        </Pressable>
      </View>

      {/* UGC report sheet (Apple 1.2): a shared memory is user-generated content. */}
      <ReportModal
        visible={reportOpen}
        onClose={() => setReportOpen(false)}
        title="Report this memory"
        subtitle="Report inappropriate, abusive or privacy-breaking photos and notes."
        onSubmit={async (reason, details) => {
          await submitReport.mutateAsync({
            targetType: 'memory',
            targetId: memory.id,
            reason,
            details,
          });
        }}
      />
    </View>
  );
}
