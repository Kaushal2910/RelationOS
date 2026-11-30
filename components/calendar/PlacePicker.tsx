import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { TextField } from '../ui/TextField';
import { usePlaces } from '../../lib/queries/usePlaces';
import type { WishlistItem } from '../../lib/queries/useWishlist';

interface PlacePickerProps {
  value: string | null;
  onChange: (placeId: string | null) => void;
  wishlist: WishlistItem[] | undefined;
}

/**
 * Wishlist / cross-database place selector shared by the calendar create and
 * edit screens.
 *
 * It owns local state and a query, so it must be a real component: calling its
 * hooks from inside a `Controller` render prop broke the rules of hooks.
 */
export function PlacePicker({ value, onChange, wishlist }: PlacePickerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const { data: allPlaces } = usePlaces();

  const displayedPlaces = useMemo(() => {
    if (!searchQuery.trim()) {
      // If query is empty, show mutually liked/wishlisted items
      return (wishlist ?? [])
        .map((item) => item.place)
        .filter((p): p is NonNullable<typeof p> => !!p);
    }
    // Otherwise, search from all active spots in the database
    const query = searchQuery.toLowerCase();
    return (allPlaces ?? []).filter(
      (place) =>
        place.name.toLowerCase().includes(query) || place.city.toLowerCase().includes(query),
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
            'rounded border px-sm py-xs',
            value === null ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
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
        {displayedPlaces.map((place) => {
          const active = value === place.id;
          return (
            <Pressable
              key={place.id}
              onPress={() => onChange(place.id)}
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
                {place.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
