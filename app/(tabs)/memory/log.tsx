import { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { X, Plus } from 'lucide-react-native';
import { TextField } from '../../../components/ui/TextField';
import { Button } from '../../../components/ui/Button';
import {
  useCreateMemory,
  useUpdateMemory,
  useMemoryById,
  insertMemoryMedia,
  removeUploadedMemoryPhotos,
  memoryKeys,
} from '../../../lib/queries/useMemories';
import { useWishlistForUser } from '../../../lib/queries/useWishlist';
import { usePartnerProfile } from '../../../lib/queries/useProfile';
import { useSessionStore } from '../../../stores/session';
import { useDataScope } from '../../../lib/dataScope';
import { uploadMemoryPhoto, getSignedMemoryUrls, nextUploadPathRef } from '../../../lib/storage';
import { resizeIfNeeded } from '../../../lib/imageResize';
import { supabase } from '../../../lib/supabase';
import { logger } from '../../../lib/logger';
import type { MemoryMediaRow } from '../../../lib/database.types';

const schema = z.object({
  title: z.string().min(1, 'Title is required'),
  note: z.string().min(1, 'Journal note is required'),
  memory_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format')
    .refine((val) => {
      const parsed = new Date(val);
      if (isNaN(parsed.getTime())) return false;
      // Extract components to avoid timezone offsets causing false invalid dates
      const [year, month, day] = val.split('-').map(Number);
      return (
        parsed.getFullYear() === year && parsed.getMonth() + 1 === month && parsed.getDate() === day
      );
    }, 'Invalid calendar date')
    .refine((val) => {
      const parsed = new Date(`${val}T00:00:00`);
      const today = new Date();
      today.setHours(23, 59, 59, 999); // Allow log until end of today
      return parsed <= today;
    }, 'Cannot log memories in the future'),
  place_id: z.string().nullable(),
});

type FormValues = z.infer<typeof schema>;

export default function LogMemoryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{
    date?: string;
    place_id?: string;
    title?: string;
    memory_id?: string;
  }>();
  const userId = useSessionStore((s) => s.session?.user.id);
  const scope = useDataScope();
  const queryClient = useQueryClient();

  // Edit mode: a memory_id param loads the existing memory into the form.
  const memoryId = params.memory_id;
  const isEdit = !!memoryId;
  const { data: existing, isLoading: loadingExisting } = useMemoryById(
    isEdit ? memoryId : undefined,
  );

  const { data: wishlist } = useWishlistForUser(userId);
  const { mutateAsync: createMemoryAsync, isPending: isSavingMemory } = useCreateMemory(scope);
  const { mutate: updateMemory, isPending: isUpdatingMemory } = useUpdateMemory(scope);

  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Existing photos in edit mode (signed URLs keyed by storage path).
  const [existingSigned, setExistingSigned] = useState<Map<string, string>>(new Map());
  const existingMedia: MemoryMediaRow[] = existing?.media ?? [];

  // ── Personal vs shared memory (PR 1.2): when paired, every new memory is
  // either "Shared with partner" (couple_id set) or "Personal (only me)"
  // (couple_id null). Edit mode follows the loaded row until toggled.
  const { data: partner } = usePartnerProfile(userId, scope.coupleId);
  const [shareChoice, setShareChoice] = useState<'partner' | 'personal' | undefined>(undefined);
  const effectiveShare: 'partner' | 'personal' = isEdit
    ? existing?.couple_id
      ? 'partner'
      : 'personal'
    : (shareChoice ?? (scope.coupleId ? 'partner' : 'personal'));

  const {
    control,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: params.title || '',
      note: '',
      memory_date: params.date || new Date().toISOString().split('T')[0],
      place_id: params.place_id || null,
    },
  });

  // Prefill the form from the loaded memory (edit mode).
  useEffect(() => {
    if (existing) {
      setValue('title', existing.title ?? '');
      setValue('note', existing.note ?? '');
      setValue('memory_date', existing.memory_date);
      setValue('place_id', existing.place_id);
      if (existing.media?.length) {
        getSignedMemoryUrls(existing.media.map((m) => m.url)).then(setExistingSigned);
      }
    }
  }, [existing, setValue]);

  const pickImage = async () => {
    if (images.length >= 9) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 9 - images.length,
      quality: 0.8,
    });

    if (!result.canceled && result.assets) {
      // Downscale each picked photo to <=1600px before upload (10-15x smaller
      // storage/egress) — best-effort, never blocks the flow.
      const resized = await Promise.all(result.assets.map((asset) => resizeIfNeeded(asset.uri)));
      setImages((prev) => [...prev, ...resized].slice(0, 9));
    }
  };

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  /** Upload the picked photos to Storage and attach them via query layer. */
  const uploadNewImages = async (memoryRowId: string, startPos: number, ownerId: string) => {
    for (let i = 0; i < images.length; i++) {
      const uri = images[i];
      // No Date.now() here: the loop index makes the fallback name unique, and
      // an impure call would make this render-phase code non-idempotent.
      const name = uri.split('/').pop() || `photo_${startPos + i}.jpg`;
      const path = await uploadMemoryPhoto(ownerId, memoryRowId, {
        uri,
        name,
        type: 'image/jpeg',
      });

      await insertMemoryMedia({
        memoryId: memoryRowId,
        url: path,
        position: startPos + i,
      });
    }
  };

  const onSubmit = async (values: FormValues) => {
    if (!userId) return;
    // Edit mode: don't save until the existing memory (and its photo count)
    // has loaded, or new-photo positions could collide with existing ones.
    if (isEdit && !existing) {
      setError(loadingExisting ? 'Loading your memory…' : 'Memory not found.');
      return;
    }
    if (!isEdit && images.length === 0) {
      setError('At least one photo is required to save a memory.');
      return;
    }
    setUploading(true);
    setError(null);

    try {
      if (isEdit && memoryId) {
        // 1. Update the memory text fields.
        await new Promise<void>((resolve, reject) => {
          updateMemory(
            {
              id: memoryId,
              updates: {
                title: values.title,
                note: values.note,
                memory_date: values.memory_date,
                place_id: values.place_id,
              },
            },
            {
              onSuccess: () => resolve(),
              onError: (err) => reject(err),
            },
          );
        });
        // 2. Append newly picked photos.
        if (images.length > 0) {
          await uploadNewImages(memoryId, existingMedia.length, scope.coupleId ?? userId);
        }
        queryClient.invalidateQueries({ queryKey: memoryKeys.byId(memoryId) });
        router.back();
        return;
      }

      // ── Create path ────────────────────────────────────────────────
      // Photos go to Storage FIRST (the memory id isn't known yet — the
      // path prefix is a throwaway ref), then the memory row, then the
      // media rows. If any DB step fails, `catch` best-effort removes the
      // uploaded files (and a just-created empty memory): no empty memories,
      // no orphan Storage objects.
      const ownerId = scope.coupleId ?? userId;
      // Throwaway path prefix (never a memory id): generated in lib/storage.
      const pathRef = nextUploadPathRef();

      const uploadedPaths: string[] = [];
      for (let i = 0; i < images.length; i++) {
        const uri = images[i];
        const name = uri.split('/').pop() || `photo_${i}.jpg`;
        const path = await uploadMemoryPhoto(ownerId, pathRef, {
          uri,
          name,
          type: 'image/jpeg',
        });
        uploadedPaths.push(path);
      }

      const coupleForThisMemory = effectiveShare === 'partner' ? (scope.coupleId ?? null) : null;
      let createdMemoryId: string | null = null;
      try {
        const created = await createMemoryAsync({
          created_by: userId,
          title: values.title,
          note: values.note,
          memory_date: values.memory_date,
          calendar_item_id: null,
          place_id: values.place_id,
          couple_id: coupleForThisMemory,
        });
        createdMemoryId = created.id;

        for (let i = 0; i < uploadedPaths.length; i++) {
          await insertMemoryMedia({
            memoryId: created.id,
            url: uploadedPaths[i],
            position: i,
          });
        }
      } catch (dbErr) {
        // Best-effort rollback: filed photos + any empty memory row.
        await removeUploadedMemoryPhotos(uploadedPaths);
        if (createdMemoryId) {
          await supabase
            .from('memories')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', createdMemoryId)
            .then(
              () => {},
              () => {},
            );
        }
        throw dbErr;
      }

      router.back();
    } catch (err: any) {
      logger.error('[log-memory] Failed', err);
      setError(err?.message || 'Failed to save memory');
    } finally {
      setUploading(false);
    }
  };

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border px-base pb-sm pt-sm">
        <Text className="font-inter-bold text-h2 text-text">
          {isEdit ? 'Edit Memory' : 'Log Memory'}
        </Text>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        >
          <Text className="font-inter text-body text-primary">Cancel</Text>
        </Pressable>
      </View>

      <ScrollView
        className="flex-1 px-base"
        contentContainerStyle={{ paddingBottom: insets.bottom + 40, paddingTop: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <Controller
          control={control}
          name="title"
          render={({ field: { onChange, onBlur, value } }) => (
            <TextField
              label="Memory Title"
              placeholder="e.g. Lovely evening at the tea house"
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              error={errors.title?.message}
            />
          )}
        />

        {/* Shared vs Personal visibility toggle (paired users only) */}
        {scope.coupleId && (
          <View className="mb-base">
            <Text className="mb-xs font-inter-medium text-label text-text-muted">Visibility</Text>
            <View className="flex-row gap-sm">
              <Pressable
                onPress={() => setShareChoice('partner')}
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveShare === 'partner' }}
                className={[
                  'min-h-[44px] flex-1 justify-center rounded-lg border px-sm',
                  effectiveShare === 'partner'
                    ? 'border-primary bg-primary-soft'
                    : 'border-border bg-surface',
                ].join(' ')}
              >
                <Text
                  className={
                    effectiveShare === 'partner'
                      ? 'font-inter-semibold text-caption text-primary'
                      : 'font-inter text-caption text-text-muted'
                  }
                >
                  Shared with {partner?.display_name?.split(' ')[0] ?? 'partner'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setShareChoice('personal')}
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveShare === 'personal' }}
                className={[
                  'min-h-[44px] flex-1 justify-center rounded-lg border px-sm',
                  effectiveShare === 'personal'
                    ? 'border-primary bg-primary-soft'
                    : 'border-border bg-surface',
                ].join(' ')}
              >
                <Text
                  className={
                    effectiveShare === 'personal'
                      ? 'font-inter-semibold text-caption text-primary'
                      : 'font-inter text-caption text-text-muted'
                  }
                >
                  Personal (only me)
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        <Controller
          control={control}
          name="memory_date"
          render={({ field: { onChange, onBlur, value } }) => (
            <TextField
              label="Date"
              placeholder="YYYY-MM-DD"
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              error={errors.memory_date?.message}
            />
          )}
        />

        {/* Wishlist place select */}
        {wishlist && wishlist.length > 0 && (
          <View className="mb-base">
            <Text className="mb-xs font-inter-medium text-label text-text-muted">Link a Place</Text>
            <Controller
              control={control}
              name="place_id"
              render={({ field: { onChange, value } }) => (
                <View className="flex-row flex-wrap gap-xs">
                  <Pressable
                    onPress={() => onChange(null)}
                    className={[
                      'rounded border px-sm py-xs',
                      value === null
                        ? 'border-primary bg-primary-soft'
                        : 'border-border bg-surface',
                    ].join(' ')}
                  >
                    <Text
                      className={
                        value === null
                          ? 'font-inter-semibold text-caption text-primary'
                          : 'font-inter text-caption text-text-muted'
                      }
                    >
                      None
                    </Text>
                  </Pressable>
                  {wishlist.map((item) => {
                    if (!item.place) return null;
                    const active = value === item.place.id;
                    return (
                      <Pressable
                        key={item.place.id}
                        onPress={() => onChange(item.place!.id)}
                        className={[
                          'rounded border px-sm py-xs',
                          active ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
                        ].join(' ')}
                      >
                        <Text
                          className={
                            active
                              ? 'font-inter-semibold text-caption text-primary'
                              : 'font-inter text-caption text-text-muted'
                          }
                        >
                          {item.place.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            />
          </View>
        )}

        <Controller
          control={control}
          name="note"
          render={({ field: { onChange, onBlur, value } }) => (
            <TextField
              label="Journal Entry"
              placeholder="Write your story..."
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              multiline
              numberOfLines={4}
              error={errors.note?.message}
            />
          )}
        />

        {/* Photo Grid */}
        <View className="mb-lg">
          <Text className="mb-xs font-inter-medium text-label text-text-muted">
            {isEdit ? 'Photos (add more)' : 'Photos (Required, Max 9)'}{' '}
            <Text className="text-pass">*</Text>
          </Text>
          <View className="flex-row flex-wrap gap-sm">
            {existingMedia.map((m) => {
              const uri = existingSigned.get(m.url);
              if (!uri) return null;
              return (
                <View
                  key={m.id}
                  className="relative h-24 w-24 overflow-hidden rounded-lg bg-surface-alt"
                >
                  <Image
                    source={{ uri }}
                    style={{ width: '100%', height: '100%' }}
                    contentFit="cover"
                  />
                </View>
              );
            })}
            {images.map((uri, idx) => (
              <View
                key={uri}
                className="relative h-24 w-24 overflow-hidden rounded-lg bg-surface-alt"
              >
                <Image
                  source={{ uri }}
                  style={{ width: '100%', height: '100%' }}
                  contentFit="cover"
                />
                <Pressable
                  onPress={() => removeImage(idx)}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Remove photo"
                  className="absolute right-1 top-1 h-9 w-9 items-center justify-center rounded-full bg-black/60"
                >
                  <X size={16} color="#FFFFFF" />
                </Pressable>
              </View>
            ))}
            {existingMedia.length + images.length < 9 && (
              <Pressable
                onPress={pickImage}
                accessibilityRole="button"
                accessibilityLabel="Add photos"
                className="h-24 w-24 items-center justify-center rounded-lg border border-dashed border-border bg-surface"
              >
                <Plus size={28} className="text-text-muted" />
                <Text className="font-sans text-[10px] text-text-subtle">Add Photo</Text>
              </Pressable>
            )}
          </View>
        </View>

        {error ? (
          <Text className="mb-base font-sans text-caption text-pass" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}

        <View className="mt-base">
          <Button
            label={isEdit ? 'Save Changes' : 'Save Memory'}
            onPress={handleSubmit(onSubmit)}
            loading={isSavingMemory || isUpdatingMemory || uploading}
          />
        </View>
      </ScrollView>
    </View>
  );
}
