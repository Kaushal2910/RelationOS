import { useState, useMemo, useCallback } from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { applyScope, useDataScope } from '../../lib/dataScope';
import { useCalendarMonth, CalendarItem } from '../../lib/queries/useCalendar';
import { useMemoriesByDate, Memory } from '../../lib/queries/useMemories';
import { useTheme } from '../../theme/useTheme';
import { CalendarGrid } from '../../components/calendar/CalendarGrid';
import { AgendaList } from '../../components/calendar/AgendaList';
import { NostalgiaCard } from '../../components/calendar/NostalgiaCard';
import { format, startOfMonth, endOfMonth, addMonths, isSameDay, parseISO } from 'date-fns';

// Create a query hook to load all memories in the current month range (added inline/reusing standard logic)
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import type { DataScope } from '../../lib/dataScope';
import { scopeKey } from '../../lib/scope';

function useMemoriesMonth(scope: DataScope, monthStart: string, monthEnd: string) {
  return useQuery({
    queryKey: ['memories', scopeKey(scope), 'month', monthStart, monthEnd],
    queryFn: async () => {
      const { data, error } = await applyScope(
        supabase.from('memories').select('*, place:places(*), media:memory_media(*)'),
        scope,
      )
        .gte('memory_date', monthStart)
        .lte('memory_date', monthEnd)
        .is('deleted_at', null)
        .order('memory_date', { ascending: true });
      if (error) throw error;
      return (data ?? []) as Memory[];
    },
    staleTime: 60_000,
    enabled: !!scope.userId,
  });
}

/**
 * Calendar screen with monthly grid (always pinned at top) and scrollable agenda view.
 * Shows nostalgia card for "on this day" memories.
 */
export default function CalendarScreen() {
  const insets = useSafeAreaInsets();
  const { tokens } = useTheme();
  const router = useRouter();
  const scope = useDataScope();

  // Current month state
  const [currentMonth, setCurrentMonth] = useState<Date>(new Date());
  const monthStart = useMemo<Date>(() => startOfMonth(currentMonth), [currentMonth]);
  const monthEnd = useMemo<Date>(() => endOfMonth(currentMonth), [currentMonth]);

  // Selected date state
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());

  // Calendar plans data
  const { data: calendarItems, isLoading: isLoadingCalendar } = useCalendarMonth(
    scope,
    format(monthStart, 'yyyy-MM-dd'),
    format(monthEnd, 'yyyy-MM-dd'),
  );

  // Memories for selected date
  const { data: memories, isLoading: isLoadingMemories } = useMemoriesByDate(
    scope,
    format(selectedDate, 'yyyy-MM-dd'),
  );

  // Memories for the whole month to show dots on calendar
  const { data: monthMemories } = useMemoriesMonth(
    scope,
    format(monthStart, 'yyyy-MM-dd'),
    format(monthEnd, 'yyyy-MM-dd'),
  );

  // Nostalgia memory: one "on this day" memory, rotated deterministically by
  // the selected day. A Math.random() pick is impure during render and would
  // change on every re-render; this stays stable and still cycles over days.
  const nostalgiaMemory = useMemo<Memory | null>(() => {
    if (!memories || memories.length === 0) return null;
    const dayIndex = Math.floor(selectedDate.getTime() / 86_400_000);
    return memories[dayIndex % memories.length];
  }, [memories, selectedDate]);

  // Calendar items for selected date
  const selectedDateItems = useMemo<CalendarItem[]>(() => {
    if (!calendarItems) return [];
    return calendarItems.filter((item: CalendarItem) =>
      isSameDay(parseISO(item.starts_at), selectedDate),
    );
  }, [calendarItems, selectedDate]);

  // Month navigation
  const goToPreviousMonth = useCallback(() => {
    setCurrentMonth((prev) => addMonths(prev, -1));
  }, []);

  const goToNextMonth = useCallback(() => {
    setCurrentMonth((prev) => addMonths(prev, 1));
  }, []);

  // Date selection handler
  const handleDateSelect = useCallback((date: Date) => {
    setSelectedDate(date);
  }, []);

  // Extract date objects for marking days with plans
  const markedDates = useMemo<Date[]>(() => {
    if (!calendarItems) return [];
    return calendarItems.map((item: CalendarItem) => parseISO(item.starts_at));
  }, [calendarItems]);

  // Extract date objects for marking days with logged memories
  const memoryDates = useMemo<Date[]>(() => {
    if (!monthMemories) return [];
    return monthMemories.map((m: Memory) => parseISO(m.memory_date));
  }, [monthMemories]);

  // Loading state
  const isLoading = isLoadingCalendar || isLoadingMemories;

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="z-50 flex-row items-center justify-between px-base pb-sm pt-sm">
        <Text className="font-inter-bold text-h1 text-text">Calendar</Text>
        <Pressable
          onPress={() =>
            router.push(`/(tabs)/memory/log?date=${format(selectedDate, 'yyyy-MM-dd')}` as any)
          }
          accessibilityRole="button"
          accessibilityLabel="Log Memory"
          className="h-10 flex-row items-center justify-center rounded-full border border-border bg-surface-alt px-base shadow-e1 active:opacity-90"
        >
          <Text className="mr-xs text-[14px]">📸</Text>
          <Text className="font-inter-semibold text-caption text-text">Log Memory</Text>
        </Pressable>
      </View>

      {/* Loading indicator */}
      {isLoading && (
        <View className="absolute inset-0 z-40 flex items-center justify-center bg-bg/50">
          <ActivityIndicator size="large" color={tokens.primary} />
        </View>
      )}

      {/* Calendar Grid (Always on top) */}
      <View className="mb-base px-base">
        <CalendarGrid
          month={currentMonth}
          selectedDate={selectedDate}
          onDateSelect={handleDateSelect}
          markedDates={markedDates}
          memoryDates={memoryDates}
          onPreviousMonth={goToPreviousMonth}
          onNextMonth={goToNextMonth}
        />
      </View>

      {/* Scrollable Agenda List below the Calendar */}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Nostalgia Card */}
        {nostalgiaMemory && (
          <View className="mb-base px-base">
            <NostalgiaCard memory={nostalgiaMemory} />
          </View>
        )}

        {/* Agenda List */}
        <View className="px-base">
          <AgendaList
            date={selectedDate}
            items={selectedDateItems}
            onCreateItem={() => router.push('/(tabs)/calendar/create-item' as any)}
            onItemPress={(item: CalendarItem) => {
              router.push({
                pathname: '/(tabs)/calendar/edit-item' as any,
                params: { id: item.id },
              });
            }}
          />
        </View>
      </ScrollView>
    </View>
  );
}
