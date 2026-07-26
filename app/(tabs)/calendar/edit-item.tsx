import { useState, useEffect, useMemo } from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { TextField } from '../../../components/ui/TextField';
import { Button } from '../../../components/ui/Button';
import { DateTimePickerField } from '../../../components/ui/DateTimePickerField';
import { useUpdateCalendarItem, useDeleteCalendarItem, useCalendarItemById } from '../../../lib/queries/useCalendar';
import { useWishlist } from '../../../lib/queries/useWishlist';
import { usePlaces } from '../../../lib/queries/usePlaces';
import { useSessionStore } from '../../../stores/session';
import { useProfile } from '../../../lib/queries/useProfile';
import { useTheme } from '../../../theme/useTheme';
import { startOfMonth, endOfMonth, format } from 'date-fns';

const schema = z.object({
  title: z.string().min(1, 'Title is required'),
  starts_at: z.date(),
  type: z.enum(['date', 'anniversary', 'birthday', 'trip', 'movie_night', 'reservation', 'event', 'other']),
  place_id: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(['planned', 'done', 'cancelled']),
});

type FormValues = z.infer<typeof schema>;

const TYPES = [
  { label: 'Date Night', value: 'date' },
  { label: 'Anniversary', value: 'anniversary' },
  { label: 'Birthday', value: 'birthday' },
  { label: 'Trip', value: 'trip' },
  { label: 'Movie Night', value: 'movie_night' },
  { label: 'Reservation', value: 'reservation' },
  { label: 'Event', value: 'event' },
  { label: 'Other', value: 'other' },
] as const;

const STATUSES = [
  { label: 'Planned', value: 'planned' },
  { label: 'Completed', value: 'done' },
  { label: 'Cancelled', value: 'cancelled' },
] as const;

export default function EditCalendarItemScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { tokens } = useTheme();
  const { id } = useLocalSearchParams<{ id: string; place_id?: string }>();
  const userId = useSessionStore((s) => s.session?.user.id);
  const { data: profile } = useProfile(userId);
  const coupleId = profile?.couple_id ?? undefined;

  const { data: wishlist } = useWishlist(coupleId);
  const { mutate: updateItem, isPending: isUpdating } = useUpdateCalendarItem(coupleId);
  const { mutate: deleteItem, isPending: isDeleting } = useDeleteCalendarItem(coupleId);

  // Fetch the calendar item directly by ID — no month-range restriction.
  const { data: calendarItem, isLoading } = useCalendarItemById(coupleId, id);

  const { control, handleSubmit, reset, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: '',
      starts_at: new Date(),
      type: 'date',
      place_id: null,
      notes: '',
      status: 'planned',
    },
  });

  useEffect(() => {
    if (calendarItem) {
      reset({
        title: calendarItem.title,
        starts_at: new Date(calendarItem.starts_at),
        type: calendarItem.type as any,
        place_id: calendarItem.place_id,
        notes: calendarItem.notes ?? '',
        status: calendarItem.status as any,
      });
    }
  }, [calendarItem, reset]);

  const onSubmit = (values: FormValues) => {
    if (!id || !userId || !coupleId) return;

    updateItem(
      {
        id,
        updates: {
          title: values.title,
          type: values.type,
          starts_at: values.starts_at.toISOString(),
          place_id: values.place_id,
          notes: values.notes || null,
          status: values.status,
        },
      },
      {
        onSuccess: () => router.back(),
        onError: (err) => {
          Alert.alert('Error updating plan', err.message);
        },
      }
    );
  };

  const handleDelete = () => {
    if (!id || !coupleId) return;

    Alert.alert(
      'Delete Plan',
      'Are you sure you want to delete this plan?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            deleteItem(id, {
              onSuccess: () => router.back(),
              onError: (err) => {
                Alert.alert('Error deleting plan', err.message);
              },
            });
          },
        },
      ]
    );
  };

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-bg" style={{ paddingTop: insets.top }}>
        <ActivityIndicator size="large" color={tokens.primary} />
      </View>
    );
  }

  if (!calendarItem) {
    return (
      <View className="flex-1 items-center justify-center p-base bg-bg" style={{ paddingTop: insets.top }}>
        <Text className="font-inter-bold text-h2 text-text">Plan Not Found</Text>
        <Text className="font-inter text-body text-text-muted mt-sm text-center">
          This plan may have been deleted or doesn't belong to your couple session.
        </Text>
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
        <Text className="font-inter-bold text-h2 text-text">Edit Plan</Text>
        <Pressable onPress={() => router.back()} accessibilityRole="button">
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
              label="Event Title"
              placeholder="e.g. Dinner date"
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              error={errors.title?.message}
            />
          )}
        />

        {/* Type selector */}
        <Text className="mb-xs font-inter-medium text-label text-text-muted">Event Type</Text>
        <Controller
          control={control}
          name="type"
          render={({ field: { onChange, value } }) => (
            <View className="mb-base flex-row flex-wrap gap-sm">
              {TYPES.map((t) => {
                const active = t.value === value;
                return (
                  <Pressable
                    key={t.value}
                    onPress={() => onChange(t.value)}
                    className={[
                      'min-h-[40px] justify-center rounded-pill border px-md',
                      active ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
                    ].join(' ')}
                  >
                    <Text className={`font-inter-medium text-caption ${active ? 'text-primary' : 'text-text-muted'}`}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        />

        {/* Status selector */}
        <Text className="mb-xs font-inter-medium text-label text-text-muted">Status</Text>
        <Controller
          control={control}
          name="status"
          render={({ field: { onChange, value } }) => (
            <View className="mb-base flex-row flex-wrap gap-sm">
              {STATUSES.map((s) => {
                const active = s.value === value;
                return (
                  <Pressable
                    key={s.value}
                    onPress={() => onChange(s.value)}
                    className={[
                      'min-h-[40px] justify-center rounded-pill border px-md',
                      active ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
                    ].join(' ')}
                  >
                    <Text className={`font-inter-medium text-caption ${active ? 'text-primary' : 'text-text-muted'}`}>
                      {s.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        />

        {/* Date and time fields inline using native pickers */}
        <View className="flex-row gap-base">
          <View className="flex-1">
            <Controller
              control={control}
              name="starts_at"
              render={({ field: { onChange, value } }) => (
                <DateTimePickerField
                  label="Date"
                  mode="date"
                  value={value}
                  onChange={(date) => {
                    const newDate = new Date(value);
                    newDate.setFullYear(date.getFullYear(), date.getMonth(), date.getDate());
                    onChange(newDate);
                  }}
                  error={errors.starts_at?.message}
                />
              )}
            />
          </View>
          <View className="flex-1">
            <Controller
              control={control}
              name="starts_at"
              render={({ field: { onChange, value } }) => (
                <DateTimePickerField
                  label="Time"
                  mode="time"
                  value={value}
                  onChange={(time) => {
                    const newDate = new Date(value);
                    newDate.setHours(time.getHours(), time.getMinutes(), 0, 0);
                    onChange(newDate);
                  }}
                  error={errors.starts_at?.message}
                />
              )}
            />
          </View>
        </View>

        {/* Wishlist place select with Search */}
        <View className="mb-base mt-sm">
          <Text className="mb-xs font-inter-medium text-label text-text-muted">Link a Saved Spot</Text>

          <Controller
            control={control}
            name="place_id"
            render={({ field: { onChange, value } }) => {
              const [searchQuery, setSearchQuery] = useState('');
              const { data: allPlaces } = usePlaces();

              const displayedPlaces = useMemo(() => {
                if (!searchQuery.trim()) {
                  // If query is empty, show mutually liked/wishlisted items
                  return (wishlist || []).map(item => item.place).filter((p): p is NonNullable<typeof p> => !!p);
                }
                // Otherwise, search from all active spots in the database
                return (allPlaces || []).filter(place =>
                  place.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                  place.city.toLowerCase().includes(searchQuery.toLowerCase())
                );
              }, [searchQuery, wishlist, allPlaces]);

              return (
                <View className="space-y-sm">
                  {/* Search Box */}
                  <View className="mb-sm">
                    <TextField
                      label="Search Spots"
                      placeholder="Search spot name..."
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                    />
                  </View>

                  <View className="flex-row flex-wrap gap-xs">
                    <Pressable
                      onPress={() => onChange(null)}
                      className={[
                        'px-sm py-xs rounded border',
                        value === null ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
                      ].join(' ')}
                    >
                      <Text className={value === null ? 'text-primary font-inter-semibold text-caption' : 'text-text-muted font-inter text-caption'}>
                        None
                      </Text>
                    </Pressable>
                    {displayedPlaces.map((place) => {
                      const active = value === place.id;
                      return (
                        <Pressable
                          key={place.id}
                          onPress={() => onChange(place.id)}
                          className={[
                            'px-sm py-xs rounded border',
                            active ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
                          ].join(' ')}
                        >
                          <Text className={active ? 'text-primary font-inter-semibold text-caption' : 'text-text-muted font-inter text-caption'}>
                            {place.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            }}
          />
        </View>

        <Controller
          control={control}
          name="notes"
          render={({ field: { onChange, onBlur, value } }) => (
            <TextField
              label="Notes"
              placeholder="Add details, dress code, etc."
              value={value || ''}
              onChangeText={onChange}
              onBlur={onBlur}
              multiline
              numberOfLines={3}
            />
          )}
        />

        <View className="mt-base flex-col gap-sm">
          <Button
            label="Update Plan"
            onPress={handleSubmit(onSubmit)}
            loading={isUpdating}
          />
          <Button
            label="Delete Plan"
            onPress={handleDelete}
            variant="ghost"
            loading={isDeleting}
          />
        </View>
      </ScrollView>
    </View>
  );
}
