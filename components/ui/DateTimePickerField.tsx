import { useState } from 'react';
import { View, Text, Pressable, Platform, Modal } from 'react-native';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { format } from 'date-fns';
import { Calendar, Clock } from 'lucide-react-native';
import { useTheme } from '../../theme/useTheme';

interface DateTimePickerFieldProps {
  label: string;
  value: Date;
  mode: 'date' | 'time';
  onChange: (date: Date) => void;
  error?: string;
}

export function DateTimePickerField({
  label,
  value,
  mode,
  onChange,
  error,
}: DateTimePickerFieldProps) {
  const { tokens, scheme } = useTheme();
  // The iOS sheet renders in a native Modal: insets come from the provider above
  // it (React context crosses the Modal boundary), and the sheet needs its own
  // bottom padding so "Done" and the spinner clear the home indicator.
  const insets = useSafeAreaInsets();
  const [show, setShow] = useState(false);

  const handlePickerChange = (event: DateTimePickerEvent, selectedDate?: Date) => {
    // Android picker closes automatically on selection
    if (Platform.OS === 'android') {
      setShow(false);
    }
    if (selectedDate) {
      onChange(selectedDate);
    }
  };

  const formattedValue = mode === 'date' ? format(value, 'yyyy-MM-dd') : format(value, 'HH:mm');

  const Icon = mode === 'date' ? Calendar : Clock;
  // Real resolved scheme from the theme (the old string-match heuristic broke
  // when light tokens changed), PR 1.2.
  const isDark = scheme === 'dark';

  return (
    <View className="mb-base w-full">
      <Text className="mb-xs font-inter-medium text-label text-text-muted">{label}</Text>

      <Pressable
        onPress={() => setShow(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${formattedValue}`}
        className={[
          'min-h-[52px] flex-row items-center justify-between rounded-lg border bg-surface px-base',
          error ? 'border-pass' : 'border-border',
        ].join(' ')}
      >
        <Text className="font-sans text-body text-text">{formattedValue}</Text>
        <Icon size={20} color={tokens.textMuted} />
      </Pressable>

      {error && (
        <Text className="mt-xs font-sans text-caption text-pass" accessibilityRole="alert">
          {error}
        </Text>
      )}

      {show &&
        (Platform.OS === 'ios' ? (
          <Modal transparent animationType="slide" visible={show}>
            <View className="flex-1 justify-end bg-black/45">
              <View
                className="rounded-t-card border-t border-border bg-surface p-base"
                style={{ paddingBottom: insets.bottom + 32 }}
              >
                <View className="mb-base flex-row items-center justify-between border-b border-border pb-sm">
                  <Text className="font-inter-semibold text-body text-text">
                    Select {mode === 'date' ? 'Date' : 'Time'}
                  </Text>
                  <Pressable onPress={() => setShow(false)}>
                    <Text className="font-inter-semibold text-body text-primary">Done</Text>
                  </Pressable>
                </View>
                <DateTimePicker
                  value={value}
                  mode={mode}
                  display="spinner"
                  is24Hour={true}
                  onChange={handlePickerChange}
                  style={{ height: 200 }}
                  themeVariant={isDark ? 'dark' : 'light'}
                />
              </View>
            </View>
          </Modal>
        ) : (
          <DateTimePicker
            value={value}
            mode={mode}
            display="default"
            is24Hour={true}
            onChange={handlePickerChange}
          />
        ))}
    </View>
  );
}
