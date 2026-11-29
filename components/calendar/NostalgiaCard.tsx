import { View, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { format, parseISO } from 'date-fns';
import type { Memory } from '../../lib/queries/useMemories';

interface NostalgiaCardProps {
  memory: Memory;
}

export function NostalgiaCard({ memory }: NostalgiaCardProps) {
  const router = useRouter();
  const dateStr = memory.memory_date ? format(parseISO(memory.memory_date), 'MMMM d, yyyy') : '';

  return (
    <Pressable
      onPress={() => router.push({ pathname: '/memory/[id]', params: { id: memory.id } } as any)}
      className="mb-base flex-row items-center gap-base overflow-hidden rounded-[24px] border border-primary/10 bg-primary-soft p-base active:opacity-90"
    >
      <View className="flex-1 flex-col justify-center">
        <Text className="font-inter-semibold text-overline uppercase tracking-wider text-primary">
          On This Day
        </Text>
        <Text className="mt-2xs font-inter-bold text-body text-text" numberOfLines={1}>
          {memory.title || memory.place?.name || 'Date Memory'}
        </Text>
        {memory.note ? (
          <Text className="mt-3xs font-sans text-caption text-text-muted" numberOfLines={2}>
            {memory.note}
          </Text>
        ) : null}
        <Text className="font-inter mt-xs text-caption text-primary">{dateStr}</Text>
      </View>
    </Pressable>
  );
}
