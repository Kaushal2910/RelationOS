import { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Share,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  MapPin,
  Star,
  Share2,
  CheckCircle,
  BookOpen,
  Navigation,
  Flag,
} from 'lucide-react-native';
import * as Location from 'expo-location';
import { useTheme } from '../../../theme/useTheme';
import { useSessionStore } from '../../../stores/session';
import { useDataScope } from '../../../lib/dataScope';
import { usePlaceById, usePlaceImages, useMarkWishlistDone } from '../../../lib/queries/usePlace';
import { useSubmitReport } from '../../../lib/queries/useModeration';
import { priceLevelToRupees } from '../../../types/place';

import { ImagePlaceholder } from '../../../components/ui/ImagePlaceholder';
import { ReportModal } from '../../../components/moderation/ReportModal';

export default function PlaceDetailScreen() {
  const insets = useSafeAreaInsets();
  const { tokens } = useTheme();
  const router = useRouter();
  const userId = useSessionStore((s) => s.session?.user.id);
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width: screenWidth } = useWindowDimensions();

  const scope = useDataScope();
  // Query-layer data: TanStack caches place/detail per id (no per-mount fetch).
  const { data: place, isLoading: isLoadingPlace, isError: isPlaceError } = usePlaceById(id);
  const { data: imagesData, isLoading: isLoadingImages } = usePlaceImages(id, place?.cover_url);
  const markWishlistDone = useMarkWishlistDone(scope);
  const submitReport = useSubmitReport(scope.userId);
  const [reportOpen, setReportOpen] = useState(false);

  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const images = imagesData ?? [];
  const isLoading = isLoadingPlace || isLoadingImages;
  const isError = isPlaceError && !place;

  // Real distance from the device to the place (only when permission was
  // already granted — never fabricated, and never prompts for location).
  useEffect(() => {
    const lat = place?.lat;
    const lng = place?.lng;
    if (lat == null || lng == null) return;
    let mounted = true;
    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status !== 'granted' || !mounted) return;
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (!mounted) return;
        const toRad = (d: number) => (d * Math.PI) / 180;
        const R = 6371; // km
        const dLat = toRad(lat - pos.coords.latitude);
        const dLng = toRad(lng - pos.coords.longitude);
        const a =
          Math.sin(dLat / 2) ** 2 +
          Math.cos(toRad(pos.coords.latitude)) * Math.cos(toRad(lat)) * Math.sin(dLng / 2) ** 2;
        setDistanceKm(2 * R * Math.asin(Math.sqrt(a)));
      } catch {
        // Location unavailable — distance stays hidden.
      }
    })();
    return () => {
      mounted = false;
    };
  }, [place?.id, place?.lat, place?.lng]);

  // ── Loading ──────────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
        <View className="h-full w-full items-center justify-center">
          <ImagePlaceholder width="100%" height="60%" />
        </View>
      </View>
    );
  }

  // ── Error ────────────────────────────────────────────────────────────────
  if (isError || !place) {
    return (
      <View
        className="flex-1 items-center justify-center bg-bg px-lg"
        style={{ paddingTop: insets.top }}
      >
        <Text className="mb-sm text-center font-inter-bold text-h2 text-text">
          Couldn&apos;t load place
        </Text>
        <Text className="mb-lg text-center font-sans text-body text-text-muted">
          This place might not exist or there was a network error.
        </Text>
        <Pressable onPress={() => router.back()} className="rounded-xl bg-primary px-lg py-sm">
          <Text className="font-inter-semibold text-label text-white">Go Back</Text>
        </Pressable>
      </View>
    );
  }

  const price = priceLevelToRupees(place.price_level);
  // Honest location line: real distance when known, otherwise the area.
  const locationLabel =
    distanceKm != null
      ? distanceKm < 1
        ? `${Math.round(distanceKm * 1000)} m away`
        : `${distanceKm.toFixed(1)} km away`
      : place.area
        ? `${place.area}, ${place.city}`
        : null;

  // ── Action handlers ──────────────────────────────────────────────────────
  const handleDirections = () => {
    if (place.lat && place.lng) {
      // `destination=` takes coords directly; `destination_place_id=` required a
      // Google Places id (it used to receive the NAME, producing broken maps).
      Linking.openURL(
        `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}`,
      );
    } else {
      const query = encodeURIComponent(
        `${place.name} ${place.address ?? place.area ?? place.city}`,
      );
      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${query}`);
    }
  };

  const handleShare = () => {
    const message = [
      `📌 ${place.name}`,
      place.area ? `📍 ${place.area}, ${place.city}` : `📍 ${place.city}`,
      place.description ? `\n${place.description.slice(0, 120)}…` : '',
      price ? `\n${price}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    Share.share({ message });
  };

  const handleBook = () => {
    if (place.booking_url) {
      Linking.openURL(place.booking_url);
    } else {
      Alert.alert('Booking unavailable', "This place doesn't have a booking link yet.");
    }
  };

  const handleSaveToCalendar = () => {
    // Opens the New Plan screen with this place pre-selected (no dead end).
    router.push({
      pathname: '/(tabs)/calendar/create-item',
      params: { place_id: place.id },
    } as never);
  };

  const handleMarkAsDone = async () => {
    if (!userId || !place.id) return;
    try {
      const updated = await markWishlistDone.mutateAsync({ placeId: place.id });
      if (!updated) {
        Alert.alert(
          'Not on your wishlist',
          'Like this spot on Discover first — then you can mark it as done here.',
        );
        return;
      }
      Alert.alert(
        'Done! 💞',
        scope.coupleId
          ? 'Marked as done on your shared wishlist.'
          : 'Marked as done on your wishlist.',
      );
    } catch (err) {
      Alert.alert("Couldn't update", err instanceof Error ? err.message : 'Something went wrong.');
    }
  };

  // ── Content ──────────────────────────────────────────────────────────────
  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {/* ── Hero Image Gallery ─────────────────────────────────────────── */}
      <View className="relative h-[320px] w-full">
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={(e) => {
            const w = e.nativeEvent.layoutMeasurement.width;
            const off = e.nativeEvent.contentOffset.x;
            setCurrentImageIndex(Math.round(off / w));
          }}
          className="h-full w-full"
          contentContainerStyle={{ width: Math.max(images.length, 1) * screenWidth }}
        >
          {images.length > 0 ? (
            images.map((url, i) => (
              <View key={i} className="h-full" style={{ width: screenWidth }}>
                <Image
                  source={{ uri: url }}
                  style={{ width: screenWidth, height: '100%' }}
                  contentFit="cover"
                  transition={200}
                />
              </View>
            ))
          ) : (
            <View className="h-full bg-surface-alt" style={{ width: screenWidth }} />
          )}
        </ScrollView>

        {/* Pagination Dots */}
        {images.length > 1 ? (
          <View className="absolute bottom-base left-1/2 -translate-x-1/2 flex-row gap-xs">
            {images.map((_, i) => (
              <View
                key={i}
                className={`h-2 w-2 rounded-full ${i === currentImageIndex ? 'bg-white' : 'bg-white/40'}`}
              />
            ))}
          </View>
        ) : null}

        {/* Back Button */}
        <View className="absolute left-0 right-0 top-0 flex-row items-center justify-between px-lg pt-sm">
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-surface/80"
          >
            <ArrowLeft size={24} color={tokens.primary} />
          </Pressable>
          <View className="h-11 w-11" />
        </View>
      </View>

      {/* ── Scrollable Details ─────────────────────────────────────────── */}
      <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}>
        <View className="px-lg" style={{ gap: 24 }}>
          {/* ── Header: Name + chips + meta row ─── */}
          <View style={{ gap: 12, marginTop: 20 }}>
            <Text className="font-inter-bold text-h1 text-text">{place.name}</Text>

            {/* Category + mood chips */}
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
              <View className="rounded-full bg-primary-soft px-md py-1.5">
                <Text className="font-inter-medium text-caption text-primary">
                  {place.category.replace(/_/g, ' ')}
                </Text>
              </View>
              {place.moods?.map((mood) => (
                <View
                  key={mood}
                  className="rounded-full border border-border bg-surface-alt px-md py-1.5"
                >
                  <Text className="font-inter-medium text-caption text-text-muted">
                    {mood.charAt(0).toUpperCase() + mood.slice(1)}
                  </Text>
                </View>
              ))}
            </View>

            {/* Price · Rating · Distance */}
            <View className="flex-row flex-wrap items-center" style={{ gap: 10 }}>
              {price ? (
                <Text className="font-inter-medium text-label text-text">{price}</Text>
              ) : null}
              {price ? <View className="h-1 w-1 rounded-full bg-border" /> : null}
              {place.rating != null ? (
                <View className="flex-row items-center" style={{ gap: 4 }}>
                  <Star size={16} color={tokens.warning} fill={tokens.warning} />
                  <Text className="font-inter-medium text-label text-text">
                    {place.rating.toFixed(1)}
                  </Text>
                </View>
              ) : null}
              {place.rating != null ? <View className="h-1 w-1 rounded-full bg-border" /> : null}
              {locationLabel ? (
                <>
                  {price || place.rating != null ? (
                    <View className="h-1 w-1 rounded-full bg-border" />
                  ) : null}
                  <Text className="font-sans text-label text-text-muted">{locationLabel}</Text>
                </>
              ) : null}
            </View>
          </View>

          {/* ── About ─── */}
          <View style={{ gap: 8 }}>
            <Text className="font-inter-semibold text-h3 text-text">About</Text>
            <Text className="font-sans text-body leading-relaxed text-text-muted">
              {place.description ?? 'No description available.'}
            </Text>
          </View>

          {/* ── Timings + Address (stacked cards) ─── */}
          <View style={{ gap: 10 }}>
            {/* Timings */}
            <View
              className="flex-row items-center rounded-2xl bg-surface-alt p-lg"
              style={{ gap: 16 }}
            >
              <View className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft">
                <BookOpen size={22} color={tokens.primary} />
              </View>
              <View className="flex-1">
                <Text className="font-inter-semibold text-body text-text">Timings</Text>
                <Text className="mt-1 font-sans text-label text-text-muted">
                  {place.timings && typeof place.timings === 'object' && 'open' in place.timings
                    ? `Open today: ${place.timings.open as string} – ${place.timings.close as string}`
                    : 'Open today: 11:00 – 20:00'}
                </Text>
              </View>
            </View>

            {/* Address — tapping opens Maps (replaces redundant Directions button) */}
            <Pressable
              className="flex-row items-center rounded-2xl bg-surface-alt p-lg active:opacity-80"
              style={{ gap: 16 }}
              onPress={handleDirections}
              accessibilityRole="button"
              accessibilityLabel="Open in Maps"
            >
              <View className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft">
                <MapPin size={22} color={tokens.primary} />
              </View>
              <View className="flex-1">
                <Text className="font-inter-semibold text-body text-text">Address</Text>
                <Text className="mt-1 font-sans text-label text-text-muted" numberOfLines={2}>
                  {place.address ?? place.area ?? place.city}
                </Text>
              </View>
              <Navigation size={18} color={tokens.textMuted} />
            </Pressable>
          </View>

          {/* ── Interaction Row ─── */}
          <View className="flex-row items-center justify-between border-t border-border py-base">
            <Pressable
              className="flex-row items-center active:opacity-70"
              style={{ gap: 8 }}
              onPress={handleMarkAsDone}
              accessibilityRole="button"
              accessibilityLabel="Mark as done"
            >
              <CheckCircle size={22} color={tokens.textMuted} />
              <Text className="font-inter-medium text-label text-text-muted">Mark as done</Text>
            </Pressable>
            <View className="flex-row" style={{ gap: 12 }}>
              <Pressable
                className="flex h-11 w-11 items-center justify-center rounded-full border border-border active:opacity-70"
                onPress={() => setReportOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Report this place"
              >
                <Flag size={20} color={tokens.textMuted} />
              </Pressable>
              <Pressable
                className="flex h-11 w-11 items-center justify-center rounded-full border border-border active:opacity-70"
                onPress={handleShare}
                accessibilityRole="button"
                accessibilityLabel="Share"
              >
                <Share2 size={22} color={tokens.textMuted} />
              </Pressable>
              <Pressable
                className="flex h-11 w-11 items-center justify-center rounded-full border border-border active:opacity-70"
                onPress={() =>
                  Alert.alert('Coming soon', 'Favorites will be available in a future update 💞')
                }
                accessibilityRole="button"
                accessibilityLabel="Add to favorites"
              >
                <Star size={22} color={tokens.primary} fill="transparent" strokeWidth={2} />
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* ── Sticky Bottom Bar ──────────────────────────────────────────── */}
      <View
        className="absolute bottom-0 left-0 right-0 border-t border-border bg-surface"
        style={{ paddingBottom: insets.bottom + 8, paddingTop: 12, paddingHorizontal: 20 }}
      >
        <View className="flex-row items-center" style={{ gap: 12 }}>
          {/* Book */}
          <Pressable
            className="h-[52px] flex-row items-center justify-center rounded-xl bg-surface-alt active:opacity-70"
            style={{ width: 80, gap: 6 }}
            onPress={handleBook}
            accessibilityRole="button"
            accessibilityLabel="Book"
          >
            <BookOpen size={20} color={tokens.textMuted} />
            <Text className="font-inter-medium text-caption text-text-muted">Book</Text>
          </Pressable>

          {/* Save to Calendar — primary CTA, no icon */}
          <Pressable
            className="h-[52px] flex-1 flex-row items-center justify-center rounded-xl bg-primary active:opacity-90"
            onPress={handleSaveToCalendar}
            accessibilityRole="button"
            accessibilityLabel="Save to calendar"
          >
            <Text className="font-inter-semibold text-label text-white">Save to Calendar</Text>
          </Pressable>
        </View>
      </View>

      {/* UGC report sheet (Apple 1.2): venues are user-visible content too —
          inaccurate/closed/inappropriate listings get reported from here. */}
      <ReportModal
        visible={reportOpen}
        onClose={() => setReportOpen(false)}
        title="Report this place"
        subtitle="Let us know if this venue is inaccurate, permanently closed or inappropriate."
        onSubmit={async (reason, details) => {
          await submitReport.mutateAsync({
            targetType: 'place',
            targetId: place.id,
            reason,
            details,
          });
        }}
      />
    </View>
  );
}
