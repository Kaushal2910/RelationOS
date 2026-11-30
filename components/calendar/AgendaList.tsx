import { View, Text, Pressable } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../../theme/useTheme';
import { format, parseISO } from 'date-fns';
import { CalendarItem } from '../../lib/queries/useCalendar';
import { Button } from '../ui/Button';
import { Calendar, MapPin, Clock, Plus } from 'lucide-react-native';

interface AgendaListProps {
  date: Date;
  items: CalendarItem[];
  onCreateItem: () => void;
  onItemPress: (item: CalendarItem) => void;
}

/**
 * Agenda list for a specific date with calendar items.
 */
export function AgendaList({ date, items, onCreateItem, onItemPress }: AgendaListProps) {
  const { tokens } = useTheme();

  return (
    <View className="mt-base flex-col gap-base">
      {/* Header */}
      <View className="flex-row items-center justify-between px-xs">
        <View className="flex-col">
          <Text className="font-inter-semibold text-overline uppercase tracking-wider text-primary">
            Agenda
          </Text>
          <Text className="font-inter-bold text-h3 text-text">{format(date, 'EEEE, MMMM d')}</Text>
        </View>
        <Button label="Add Plan" onPress={onCreateItem} variant="ghost" fullWidth={false} />
      </View>

      {/* Items list */}
      <View className="flex-col gap-md">
        {items.length > 0 ? (
          items.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => onItemPress(item)}
              className="flex-row items-center gap-base rounded-card border border-border bg-surface p-base shadow-e1 active:opacity-90"
            >
              <View className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-xl bg-surface-alt">
                {item.place?.cover_url ? (
                  <Image
                    source={{ uri: item.place.cover_url }}
                    style={{ width: '100%', height: '100%' }}
                    contentFit="cover"
                  />
                ) : (
                  <View className="h-full w-full items-center justify-center bg-surface-alt">
                    <Calendar color={tokens.textSubtle} size={24} />
                  </View>
                )}
              </View>
              <View className="h-20 flex-1 flex-col justify-between">
                <View className="flex-row items-start justify-between gap-xs">
                  <Text
                    className="flex-1 font-inter-semibold text-body-strong leading-tight text-text"
                    numberOfLines={1}
                  >
                    {item.title}
                  </Text>
                  <View className="flex-row items-center gap-xs">
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        // Route directly to edit-item instead of place detail
                        onItemPress(item);
                      }}
                      className="rounded border border-border bg-surface-alt px-2 py-1"
                    >
                      <Text className="font-inter-semibold text-[10px] text-text-muted">Edit</Text>
                    </Pressable>
                    <View
                      className={`rounded-full px-2 py-0.5 ${
                        item.status === 'planned'
                          ? 'bg-primary-soft'
                          : item.status === 'done'
                            ? 'bg-secondary-soft'
                            : 'bg-surface-alt'
                      }`}
                    >
                      <Text
                        className={`font-inter-semibold text-[10px] uppercase tracking-wider ${
                          item.status === 'planned'
                            ? 'text-primary'
                            : item.status === 'done'
                              ? 'text-secondary'
                              : 'text-text-muted'
                        }`}
                      >
                        {item.status}
                      </Text>
                    </View>
                  </View>
                </View>

                <View className="mt-1 flex-row items-center gap-xs">
                  <Clock size={14} color={tokens.textMuted} />
                  <Text className="font-inter text-caption text-text-muted">
                    {format(parseISO(item.starts_at), 'h:mm a')}
                    {item.ends_at ? ` - ${format(parseISO(item.ends_at), 'h:mm a')}` : ''}
                  </Text>
                </View>

                <View className="flex-row items-center gap-xs">
                  <MapPin size={14} color={tokens.textMuted} />
                  <Text className="font-inter text-caption text-text-muted" numberOfLines={1}>
                    {item.place?.area || item.place?.address || 'Custom Location'}
                  </Text>
                </View>
              </View>
            </Pressable>
          ))
        ) : (
          <Pressable
            onPress={onCreateItem}
            className="flex-col items-center justify-center gap-sm rounded-card border-2 border-dashed border-border bg-surface-alt p-lg py-8 active:opacity-90"
          >
            <View className="h-10 w-10 items-center justify-center rounded-full bg-primary-soft">
              <Plus size={20} color={tokens.primary} />
            </View>
            <Text className="mt-sm font-inter-semibold text-text">No plans scheduled</Text>
            <Text className="font-inter px-lg text-center text-caption text-text-muted">
              Tap here or use the buttons below to create a date plan.
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
