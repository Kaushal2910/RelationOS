import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Locate } from 'lucide-react-native';
import { useTheme } from '../../theme/useTheme';
import * as Location from 'expo-location';
import { DeckStack } from '../../components/discovery/DeckStack';
import { MatchOverlay } from '../../components/discovery/MatchOverlay';
import { useDiscoveryStore } from '../../stores/discovery';

/**
 * Discover screen. Swipe deck with 1-card-at-a-time drag, like/pass, and
 * a 3-card stack depth.
 *
 * The wishlist-INSERT Realtime subscription (mutual match detection) lives at
 * `(tabs)/_layout.tsx` so matches surface from any tab; this screen only
 * renders the deck + MatchOverlay.
 *
 * GPS is strictly opt-in: `requestForegroundPermissionsAsync` fires only on
 * an explicit "Use my location" tap, coords are cached in the discovery
 * store (no refetch on tab switches), and declining just keeps the city
 * filter — no nagging.
 */
export default function DiscoverScreen() {
  const insets = useSafeAreaInsets();
  const gps = useDiscoveryStore((s) => s.gps);
  const setGps = useDiscoveryStore((s) => s.setGps);
  const [locating, setLocating] = useState(false);
  const { tokens } = useTheme();

  const handleUseLocation = async () => {
    if (locating) return;
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setGps(null);
        Alert.alert(
          'Location off',
          "No problem — we'll keep using your city. You can change filters anytime.",
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setGps({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch {
      setGps(null);
      Alert.alert('Location unavailable', 'Falling back to your city for now.');
    } finally {
      setLocating(false);
    }
  };

  const clearLocation = () => setGps(null);

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-base pb-sm pt-sm">
        <View>
          <Text className="font-inter-bold text-h1 text-text">Discover</Text>
          <Text className="font-inter text-caption text-text-muted">
            Swipe to find your next date spot
          </Text>
        </View>
        {/* Optional GPS: opt-in, cached, smooth fallback to city */}
        <Pressable
          onPress={gps ? clearLocation : handleUseLocation}
          disabled={locating}
          accessibilityRole="button"
          accessibilityLabel={gps ? 'Clear location' : 'Use my location'}
          className={[
            'min-h-[40px] flex-row items-center justify-center gap-xs rounded-pill border px-md',
            gps ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
          ].join(' ')}
        >
          <Locate size={16} color={gps ? tokens.primary : tokens.textMuted} />
          <Text
            className={[
              'font-inter-medium text-caption',
              gps ? 'text-primary' : 'text-text-muted',
            ].join(' ')}
          >
            {locating ? 'Locating…' : gps ? 'Using location' : 'Use my location'}
          </Text>
        </Pressable>
      </View>

      {/* Deck */}
      <DeckStack />

      {/* Match celebration overlay */}
      <MatchOverlay />
    </View>
  );
}
