import { View, Text, Pressable } from 'react-native';
import {
  format,
  startOfWeek,
  endOfWeek,
  addDays,
  isSameDay,
  isSameMonth,
  startOfMonth,
  endOfMonth,
} from 'date-fns';

interface CalendarGridProps {
  month: Date;
  selectedDate: Date;
  onDateSelect: (date: Date) => void;
  markedDates: Date[];
  memoryDates?: Date[];
  onPreviousMonth: () => void;
  onNextMonth: () => void;
}

const DAYS_OF_WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/**
 * Calendar grid component with month navigation and date selection.
 */
export function CalendarGrid({
  month,
  selectedDate,
  onDateSelect,
  markedDates,
  memoryDates = [],
  onPreviousMonth,
  onNextMonth,
}: CalendarGridProps) {
  // Generate days for the month
  const monthStart = startOfMonth(month);
  const monthEnd = endOfMonth(month);
  const startDate = startOfWeek(monthStart);
  // Full trailing week too — the old endOfMonth bound chopped the last row
  // whenever the month ended mid-week (PR 1.2).
  const endDate = endOfWeek(monthEnd);

  const days = [];
  let day = startDate;

  while (day <= endDate) {
    days.push(day);
    day = addDays(day, 1);
  }

  // Check if a date has calendar items
  const hasMarkedDate = (date: Date) => {
    return markedDates.some((markedDate) => isSameDay(markedDate, date));
  };

  // Check if a date has memories
  const hasMemoryDate = (date: Date) => {
    return memoryDates.some((memoryDate) => isSameDay(memoryDate, date));
  };

  return (
    <View className="rounded-card border border-border bg-surface p-base shadow-e1">
      {/* Month navigation */}
      <View className="mb-base flex-row items-center justify-between">
        <Text className="font-inter-semibold text-h3 text-text">{format(month, 'MMMM yyyy')}</Text>
        <View className="flex-row gap-sm">
          <Pressable
            onPress={onPreviousMonth}
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-alt transition-all active:scale-95"
          >
            <Text className="font-inter-semibold text-text">←</Text>
          </Pressable>
          <Pressable
            onPress={onNextMonth}
            accessibilityRole="button"
            accessibilityLabel="Next month"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-alt transition-all active:scale-95"
          >
            <Text className="font-inter-semibold text-text">→</Text>
          </Pressable>
        </View>
      </View>

      {/* Days of week headers */}
      <View className="mb-sm flex-row">
        {DAYS_OF_WEEK.map((day, index) => (
          <View key={`${day}-${index}`} className="w-[14.28%] items-center justify-center">
            <Text className="font-inter text-center text-caption text-text-subtle">{day}</Text>
          </View>
        ))}
      </View>

      {/* Calendar grid */}
      <View className="flex-row flex-wrap">
        {days.map((day) => {
          const isCurrentMonth = isSameMonth(day, month);
          const isSelected = isSameDay(day, selectedDate);
          const isMarked = hasMarkedDate(day);
          const hasMemory = hasMemoryDate(day);

          return (
            <Pressable
              key={day.toISOString()}
              onPress={() => onDateSelect(day)}
              className="h-12 w-[14.28%] items-center justify-center"
              disabled={!isCurrentMonth}
            >
              <View
                className={`h-9 w-9 items-center justify-center rounded-full ${
                  isSelected ? 'bg-primary' : hasMemory ? 'bg-primary-soft' : ''
                }`}
              >
                <Text
                  className={`font-inter ${
                    isSelected
                      ? 'font-inter-semibold text-white'
                      : hasMemory
                        ? 'font-inter-semibold text-primary'
                        : 'font-inter text-text'
                  } ${isCurrentMonth ? '' : 'opacity-30'}`}
                >
                  {format(day, 'd')}
                </Text>
                {isMarked && (
                  <View
                    className={`absolute bottom-1 h-1 w-1 rounded-full ${
                      isSelected ? 'bg-white' : 'bg-primary'
                    }`}
                  />
                )}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
