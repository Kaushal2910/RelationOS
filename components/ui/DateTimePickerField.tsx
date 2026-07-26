import React, { useState } from 'react';
import { View, Text, Pressable, Platform, Modal } from 'react-native';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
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
  const { tokens } = useTheme();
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

  const formattedValue = mode === 'date'
    ? format(value, 'yyyy-MM-dd')
    : format(value, 'HH:mm');

  const Icon = mode === 'date' ? Calendar : Clock;
  const isDark = tokens.surface !== '#fff8f7'; // simple dark mode heuristic from theme

  return (
    <View className="mb-base w-full">
      <Text className="mb-xs font-inter-medium text-label text-text-muted">{label}</Text>

      <Pressable
        onPress={() => setShow(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${formattedValue}`}
        className={[
          'min-h-[52px] rounded-lg border bg-surface px-base flex-row items-center justify-between',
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

      {show && (
        Platform.OS === 'ios' ? (
          <Modal transparent animationType="slide" visible={show}>
            <View className="flex-1 justify-end bg-black/45">
              <View className="bg-surface p-base rounded-t-card border-t border-border pb-xl">
                <View className="flex-row justify-between items-center mb-base border-b border-border pb-sm">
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
        )
      )}
    </View>
  );
}
