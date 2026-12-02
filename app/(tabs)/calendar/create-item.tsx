import { useEffect } from 'react';
import { Alert, View, Text, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { TextField } from '../../../components/ui/TextField';
import { Button } from '../../../components/ui/Button';
import { DateTimePickerField } from '../../../components/ui/DateTimePickerField';
import { useCreateCalendarItem } from '../../../lib/queries/useCalendar';
import { useWishlistForUser } from '../../../lib/queries/useWishlist';
import { PlacePicker } from '../../../components/calendar/PlacePicker';
import { useSessionStore } from '../../../stores/session';
import { useDataScope } from '../../../lib/dataScope';

const schema = z.object({
  title: z.string().min(1, 'Title is required'),
  starts_at: z.date(),
  type: z.enum([
    'date',
    'anniversary',
    'birthday',
    'trip',
    'movie_night',
    'reservation',
    'event',
    'other',
  ]),
  place_id: z.string().nullable(),
  notes: z.string().nullable(),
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

export default function CreateCalendarItemScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { place_id } = useLocalSearchParams<{ place_id?: string }>();
  const userId = useSessionStore((s) => s.session?.user.id);
  const scope = useDataScope();

  const { data: wishlist } = useWishlistForUser(userId);
  const { mutate: createItem, isPending } = useCreateCalendarItem(scope);

  const {
    control,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: '',
      starts_at: new Date(),
      type: 'date',
      place_id: place_id || null,
      notes: '',
    },
  });

  // Watch place_id from search params and update form value if it loads after mount
  useEffect(() => {
    if (place_id) {
      setValue('place_id', place_id);
    }
  }, [place_id, setValue]);

  const onSubmit = (values: FormValues) => {
    if (!userId) return;

    createItem(
      {
        title: values.title,
        type: values.type,
        starts_at: values.starts_at.toISOString(),
        ends_at: null,
        place_id: values.place_id,
        notes: values.notes || null,
        created_by: userId,
        status: 'planned',
      },
      {
        onSuccess: () => router.back(),
        onError: (createErr) =>
          Alert.alert('Could not save plan', createErr.message || 'Check your connection.'),
      },
    );
  };

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border px-base pb-sm pt-sm">
        <Text className="font-inter-bold text-h2 text-text">New Plan</Text>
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
                      'min-h-[44px] justify-center rounded-pill border px-md',
                      active ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
                    ].join(' ')}
                  >
                    <Text
                      className={`font-inter-medium text-caption ${active ? 'text-primary' : 'text-text-muted'}`}
                    >
                      {t.label}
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
          <Text className="mb-xs font-inter-medium text-label text-text-muted">
            Link a Saved Spot
          </Text>

          <Controller
            control={control}
            name="place_id"
            render={({ field: { onChange, value } }) => (
              <PlacePicker value={value} onChange={onChange} wishlist={wishlist} />
            )}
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

        <View className="mt-base">
          <Button label="Save Plan" onPress={handleSubmit(onSubmit)} loading={isPending} />
        </View>
      </ScrollView>
    </View>
  );
}
