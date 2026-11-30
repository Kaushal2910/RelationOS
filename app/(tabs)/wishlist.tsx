import { useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Star, CalendarPlus, Sparkles, Trash2, Timer } from 'lucide-react-native';
import { useSessionStore } from '../../stores/session';
import { useDataScope } from '../../lib/dataScope';
import {
  useWishlistForUser,
  useRemoveWishlistPlace,
  type WishlistItem,
} from '../../lib/queries/useWishlist';
import { PlaceCardSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { useTheme } from '../../theme/useTheme';

const EXPIRY_NOTE_KEY = 'wishlist_expiry_note_dismissed_v1';

/**
 * Wishlist screen. Shows the union of the user's likes and — when paired —
 * mutual matches. Mutual matches glow (warning border + badge); everything
 * else carries a "You liked" attribution. Partner-only likes are never shown
 * (privacy decision, migration 0015).
 *
 * Shelf life (migration 0018): rows are kept for 14 days and then auto-
 * removed by the backend. A dismissible note explains this up front.
 */
export default function WishlistScreen() {
  const insets = useSafeAreaInsets();
  const { tokens } = useTheme();
  const router = useRouter();
  const userId = useSessionStore((s) => s.session?.user.id);
  const scope = useDataScope();

  const { data: items, isLoading, isError, refetch, isRefetching } = useWishlistForUser(userId);
  const {
    mutate: removePlace,
    isPending: isRemoving,
    variables: removingPlaceId,
  } = useRemoveWishlistPlace(userId);

  const matchCount = items?.filter((i) => i.both_liked).length ?? 0;

  // 14-day shelf-life note: shown once until the user taps "OK".
  const [showExpiryNote, setShowExpiryNote] = useState(true);
  useEffect(() => {
    AsyncStorage.getItem(EXPIRY_NOTE_KEY)
      .then((v) => {
        if (v === '1') setShowExpiryNote(false);
      })
      .catch(() => {});
  }, []);

  const dismissExpiryNote = () => {
    setShowExpiryNote(false);
    AsyncStorage.setItem(EXPIRY_NOTE_KEY, '1').catch(() => {});
  };

  const handleRemove = (placeId: string) => {
    const item = items?.find((i) => i.place_id === placeId);
    const place = item?.place;
    // Removing a mutual match also drops the shared couple row (partner's
    // own like stays, but the match glow disappears) — say so up front.
    const matchNote =
      scope.coupleId && item?.both_liked
        ? " This will also remove the match from your partner's view."
        : '';
    Alert.alert(
      'Remove from wishlist?',
      `"${place?.name ?? 'This spot'}" will be removed from your wishlist.${matchNote}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () =>
            removePlace(placeId, {
              // Optimistic removal rolled back by the hook; tell the user why
              // the place is back.
              onError: () =>
                Alert.alert('Could not remove', 'Check your connection and try again.'),
            }),
        },
      ],
    );
  };

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      <View className="px-base pb-sm pt-sm">
        <Text className="font-inter-bold text-h1 text-text">Wishlist</Text>
        {items && items.length > 0 ? (
          <Text className="mt-xs font-sans text-caption text-text-muted">
            {items.length} {items.length === 1 ? 'place' : 'places'}
            {scope.coupleId && matchCount > 0
              ? ` · ${matchCount} ${matchCount === 1 ? 'match' : 'matches'}`
              : ''}
          </Text>
        ) : null}
      </View>

      {/* 14-day shelf-life note (migration 0018) — dismissible */}
      {showExpiryNote && (
        <View className="mx-base mb-sm flex-row items-center gap-sm rounded-xl border border-warning/40 bg-warning/10 p-base">
          <Timer size={18} color={tokens.warning} />
          <Text className="font-inter flex-1 text-caption text-text">
            Saved spots are kept for <Text className="font-inter-bold">14 days</Text> and then
            auto-removed. Plan your dates before they expire!
          </Text>
          <Pressable
            onPress={dismissExpiryNote}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Dismiss 14-day note"
            className="min-h-[36px] justify-center rounded-pill bg-warning/20 px-sm"
          >
            <Text className="font-inter-semibold text-caption text-warning">OK</Text>
          </Pressable>
        </View>
      )}

      {isLoading ? (
        <View className="flex-1 px-base pt-sm">
          <PlaceCardSkeleton />
          <PlaceCardSkeleton />
        </View>
      ) : isError ? (
        <ErrorState onRetry={() => refetch()} />
      ) : !items || items.length === 0 ? (
        <EmptyState
          title="No saved spots yet"
          subtitle="Start swiping on Discover! Places you like are saved here — and if you both like the same spot, it'll glow ✨"
          actionLabel="Go to Discover"
          onAction={() => router.push('/(tabs)/discover' as never)}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.id}
          renderItem={({ item }) => (
            <WishlistCard
              item={item}
              onRemove={handleRemove}
              removing={isRemoving && removingPlaceId === item.place_id}
            />
          )}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 8,
            paddingBottom: insets.bottom + 24,
          }}
          showsVerticalScrollIndicator={false}
          onRefresh={() => refetch()}
          refreshing={isRefetching}
        />
      )}
    </View>
  );
}

function WishlistCard({
  item,
  onRemove,
  removing = false,
}: {
  item: WishlistItem;
  onRemove: (placeId: string) => void;
  removing?: boolean;
}) {
  const { tokens } = useTheme();
  const router = useRouter();
  const place = item.place;
  const likedDate = item.liked_at
    ? new Date(item.liked_at).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  if (!place) {
    return (
      <View className="mb-base rounded-card bg-surface-alt p-base">
        <Text className="font-sans text-body text-text-muted">Place not available</Text>
        {likedDate ? (
          <Text className="mt-xs font-sans text-caption text-text-subtle">
            Liked on {likedDate}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${place.name}${item.both_liked ? ', you both liked this' : ''}`}
      onPress={() => router.push(`/(tabs)/place-detail/${place.id}` as never)}
      className={[
        'mb-base overflow-hidden rounded-card bg-surface',
        item.both_liked ? 'border-2 border-warning' : 'shadow-e1',
      ].join(' ')}
      style={
        item.both_liked
          ? {
              shadowColor: tokens.warning,
              shadowOpacity: 0.45,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 0 },
              elevation: 6,
            }
          : undefined
      }
    >
      <View className="flex-row">
        {/* Thumbnail */}
        <View className="h-28 w-28">
          {place.cover_url ? (
            <Image
              source={{ uri: place.cover_url }}
              style={{ width: '100%', height: '100%' }}
              contentFit="cover"
              transition={200}
            />
          ) : (
            <View className="h-full w-full bg-surface-alt" />
          )}
        </View>

        {/* Info */}
        <View className="flex-1 justify-center p-base">
          <Text className="mb-xs font-inter-semibold text-body-strong text-text" numberOfLines={1}>
            {place.name}
          </Text>
          <Text
            className="mb-xs font-sans text-caption capitalize text-text-muted"
            numberOfLines={1}
          >
            {place.category.replace(/_/g, ' ')}
            {place.area ? ` · ${place.area}` : ''}
          </Text>
          {place.rating != null ? (
            <View className="mb-xs flex-row items-center gap-xs">
              <Star size={12} color={tokens.warning} fill={tokens.warning} />
              <Text className="font-inter-medium text-caption text-text">
                {place.rating.toFixed(1)}
              </Text>
            </View>
          ) : null}
          {item.both_liked ? (
            <View className="gap-xxs flex-row items-center">
              <Sparkles size={12} color={tokens.warning} />
              <Text className="font-inter-semibold text-caption text-warning">
                You both liked this
              </Text>
            </View>
          ) : likedDate ? (
            <Text className="font-sans text-caption text-text-subtle">You liked · {likedDate}</Text>
          ) : null}
        </View>

        {/* Shortcuts: plan a date + remove */}
        <View className="items-center justify-center gap-sm px-base pr-md">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Plan date here"
            onPress={(e) => {
              e.stopPropagation();
              router.push(`/(tabs)/calendar/create-item?place_id=${place.id}` as any);
            }}
            className="h-11 w-11 items-center justify-center rounded-full bg-primary-soft active:scale-90"
          >
            <CalendarPlus size={18} color={tokens.primary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${place.name} from wishlist`}
            disabled={removing}
            onPress={(e) => {
              e.stopPropagation();
              if (!removing) onRemove(place.id);
            }}
            className={[
              'h-11 w-11 items-center justify-center rounded-full border border-border bg-surface-alt active:scale-90',
              removing ? 'opacity-50' : '',
            ].join(' ')}
          >
            <Trash2 size={16} color={tokens.pass} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
}
