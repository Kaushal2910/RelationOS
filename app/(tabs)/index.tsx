import { useState, useMemo, useEffect } from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator, Alert, Modal } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Calendar, Camera, User, Flame, ArrowRight, Star, Coffee, Sparkles, ClipboardList } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '../../theme/useTheme';
import { useSessionStore } from '../../stores/session';
import { useProfile, useCouple, usePartnerProfile } from '../../lib/queries/useProfile';
import { useDataScope } from '../../lib/dataScope';
import { useNextCalendarItem, useUnloggedPastCalendarItem } from '../../lib/queries/useCalendar';
import { useLatestMemory, useRecentMemories } from '../../lib/queries/useMemories';
import { useActiveSnaps, useViewDailySnap, DailySnapWithUrl } from '../../lib/queries/useDailySnaps';
import { getSignedMemoryUrl } from '../../lib/storage';
import { differenceInDays, parseISO, format } from 'date-fns';
import { logger } from '../../lib/logger';
import { Skeleton } from '../../components/ui/Skeleton';

/**
 * Stitch-inspired Home/Dashboard Screen.
 * Implements greeting header, randomized uneven collage, upcoming date card,
 * latest memory card (with wrapped text), and enriched bento-grid stats.
 * Daily Check-in opens the native camera for Daily Snaps (View Once/Twice).
 */
export default function DashboardScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { tokens } = useTheme();
  const userId = useSessionStore((s) => s.session?.user.id);

  // Queries
  const { data: profile, isLoading: isLoadingProfile, error: profileErr } = useProfile(userId);
  const coupleId = profile?.couple_id;
  // Ownership scope for calendar/memory data: couple-shared when paired,
  // own rows when solo (migration 0015). Snaps/streaks stay couple-only.
  const scope = useDataScope();

  const { data: couple, isLoading: isLoadingCouple } = useCouple(coupleId ?? undefined);
  const { data: partner } = usePartnerProfile(userId, coupleId ?? undefined);
  const { data: nextDate, isLoading: isLoadingNextDate } = useNextCalendarItem(scope);
  const { data: latestMemory, isLoading: isLoadingLatestMemory } = useLatestMemory(scope);
  const { data: unloggedPastDate } = useUnloggedPastCalendarItem(scope);

  // Daily Snaps queries
  const { data: activeSnaps, isLoading: isLoadingSnaps } = useActiveSnaps(coupleId ?? undefined, userId);
  const { mutate: viewSnap } = useViewDailySnap(coupleId ?? undefined);

  // State for showing the full screen snap viewer
  const [viewingSnap, setViewingSnap] = useState<DailySnapWithUrl | null>(null);

  // Fetch recent memories to build the collage
  const { data: recentMemories } = useRecentMemories(scope, 5);

  // Signed URLs are async, so they cannot be derived purely — but each cached
  // value is tagged with the source it was signed for. That lets a stale URL be
  // dropped during render instead of being cleared by a synchronous setState
  // inside an effect (which triggers a cascading re-render).
  const memoryMediaUrl = latestMemory?.media?.[0]?.url;
  const [signedMemory, setSignedMemory] = useState<{ source: string; url: string } | null>(null);
  const memoryUrl =
    signedMemory && memoryMediaUrl && signedMemory.source === memoryMediaUrl
      ? signedMemory.url
      : null;

  const [signedCollage, setSignedCollage] = useState<{ source: unknown; urls: string[] } | null>(
    null
  );
  const collageUrls =
    signedCollage && signedCollage.source === recentMemories ? signedCollage.urls : [];

  // Find partner's unread snap
  const partnerSnap = useMemo(() => {
    if (!activeSnaps || !userId) return null;
    return activeSnaps.find(s => s.sender_id !== userId);
  }, [activeSnaps, userId]);

  // Find own active snap
  const mySnap = useMemo(() => {
    if (!activeSnaps || !userId) return null;
    return activeSnaps.find(s => s.sender_id === userId);
  }, [activeSnaps, userId]);

  // Fetch signed URL for private memory media
  useEffect(() => {
    if (!memoryMediaUrl) return;
    let cancelled = false;
    getSignedMemoryUrl(memoryMediaUrl)
      .then((url) => {
        if (!cancelled) setSignedMemory({ source: memoryMediaUrl, url });
      })
      .catch((err) => logger.error('[Dashboard] Failed to sign memory URL', err));
    return () => {
      cancelled = true;
    };
  }, [memoryMediaUrl]);

  // Sign URLs for collage images and randomize them
  useEffect(() => {
    if (!recentMemories) return;
    const mediaUrls = recentMemories
      .flatMap((m) => m.media ?? [])
      .map((med) => med.url)
      .filter((url): url is string => !!url);
    if (mediaUrls.length === 0) return;

    let cancelled = false;
    Promise.all(mediaUrls.map((url) => getSignedMemoryUrl(url)))
      .then((urls) => {
        if (cancelled) return;
        // Randomly shuffle and take up to 5 images for the collage
        const shuffled = [...urls].sort(() => 0.5 - Math.random()).slice(0, 5);
        setSignedCollage({ source: recentMemories, urls: shuffled });
      })
      .catch((err) => logger.error('[Dashboard] Failed to sign collage URLs', err));
    return () => {
      cancelled = true;
    };
  }, [recentMemories]);

  // Streak Calculation — uses last_streak_date (the real couples column;
  // the old hand-written types stub named it last_snap_at, which made the
  // streak read undefined and always render 0 — fixed by the regenerated
  // database.types.ts).
  const streak = useMemo(() => {
    if (!couple?.last_streak_date) return 0;
    try {
      const days = differenceInDays(new Date(), parseISO(couple.last_streak_date));
      return days <= 1 ? (couple.streak_count || 0) : 0;
    } catch {
      return 0;
    }
  }, [couple]);

  const handleStreakPress = () => {
    if (!coupleId) {
      Alert.alert('Solo Mode', 'Pair with a partner to start tracking your relationship streak!');
    } else {
      Alert.alert('Flame Streak 🔥', `You and your partner have shared snaps for ${streak} consecutive ${streak === 1 ? 'day' : 'days'}. Keep sharing daily snaps to maintain your streak!`);
    }
  };

  const handleCheckinPress = async () => {
    if (!coupleId) {
      Alert.alert('Solo Mode', 'Pair with a partner to send Daily Snaps!');
      return;
    }

    if (partnerSnap) {
      // Reveal the partner's snap
      setViewingSnap(partnerSnap);
      // Increment views server-side via the definer RPC (couple-scoped, sender-
      // aware). The RPC returns true when fully viewed, so the mutation also
      // hard-deletes the storage file (no more soft-orphan accumulation).
      viewSnap({ id: partnerSnap.id, mediaPath: partnerSnap.media_path });
      return;
    }

    if (mySnap) {
      Alert.alert('Snap Sent! 📸', 'You already shared your daily snap. Wait for your partner to view it or send their own!');
      return;
    }

    // Launch camera for a new snap
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Denied', 'Camera access is required to take Daily Snaps.');
      return;
    }

    try {
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 5],
        quality: 0.8,
      });

      if (!result.canceled && result.assets?.[0]?.uri) {
        router.push({
          pathname: '/(tabs)/calendar/snap-preview' as any,
          params: { uri: result.assets[0].uri },
        });
      }
    } catch (err: any) {
      Alert.alert('Error launching camera', err.message || 'Unknown error occurred.');
    }
  };

  if (profileErr) {
    return (
      <View className="flex-1 items-center justify-center p-base bg-bg" style={{ paddingTop: insets.top }}>
        <Text className="font-inter-bold text-h2 text-error">Error loading dashboard</Text>
        <Text className="font-inter text-body text-text-muted mt-sm text-center">
          {profileErr instanceof Error ? profileErr.message : 'Please check your connection.'}
        </Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-bg">
      {/* Modal for viewing snap */}
      <Modal visible={!!viewingSnap} transparent animationType="fade">
        <View className="flex-1 bg-black justify-center items-center p-base">
          {viewingSnap?.signedUrl ? (
            <View className="w-full aspect-[4/5] rounded-2xl overflow-hidden relative">
              <Image source={{ uri: viewingSnap.signedUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
              {viewingSnap.caption && (
                <View className="absolute bottom-base left-base right-base bg-black/60 p-base rounded-xl">
                  <Text className="text-white text-center font-inter italic">
                    &quot;{viewingSnap.caption}&quot;
                  </Text>
                </View>
              )}
            </View>
          ) : (
            <ActivityIndicator size="large" color="#ffffff" />
          )}

          <Pressable
            onPress={() => setViewingSnap(null)}
            className="mt-xl px-xl py-md rounded-full bg-white/20 border border-white/20 active:opacity-80"
          >
            <Text className="font-inter-semibold text-body text-white">Close Snap</Text>
          </Pressable>
        </View>
      </Modal>

      {/* Skeleton-first: the ScrollView mounts immediately and each section
          renders its own skeleton while its query resolves (no all-queries
          gate — the dashboard no longer blocks render). */}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 100 }}
        showsVerticalScrollIndicator={false}
      >
          {/* User Greeting & Avatar Section (Top) */}
          <View className="flex-row items-center justify-between mb-lg">
            {isLoadingProfile ? (
              <View className="gap-sm">
                <Skeleton className="h-7 w-40 rounded-md" />
                <Skeleton className="h-4 w-32 rounded-md" />
              </View>
            ) : (
            <View className="space-y-1">
              <Text className="font-inter-bold text-h2 text-text">
                Hi {profile?.display_name?.split(' ')[0] ?? 'Lovebird'},
              </Text>
              <Text className="font-inter text-label text-text-subtle">Ready for your next date?</Text>
            </View>
            )}

            {/* Overlapping Avatars */}
            <View className="flex-row items-center h-12 w-20 relative">
              <View className="absolute right-0 h-12 w-12 rounded-full border-2 border-white overflow-hidden bg-surface-alt shadow-sm">
                {partner?.avatar_url ? (
                  <Image source={{ uri: partner.avatar_url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                ) : (
                  <View className="w-full h-full items-center justify-center bg-primary-soft">
                    <User size={18} color={tokens.primary} />
                  </View>
                )}
              </View>
              <View className="absolute left-0 h-12 w-12 rounded-full border-2 border-white overflow-hidden bg-surface-alt shadow-sm z-10">
                {profile?.avatar_url ? (
                  <Image source={{ uri: profile.avatar_url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                ) : (
                  <View className="w-full h-full items-center justify-center bg-secondary-soft">
                    <User size={18} color={tokens.secondary} />
                  </View>
                )}
              </View>
            </View>
          </View>

          {/* Uneven Collage of Memories */}
          {collageUrls.length > 0 && (
            <View className="mb-lg">
              <Text className="font-inter-bold text-overline text-text-subtle uppercase px-md mb-sm">Recent Moments</Text>
              <View className="flex-row gap-xs h-32">
                {collageUrls.slice(0, 4).map((url, index) => {
                  const rotations = ['1deg', '-2deg', '3deg', '-1deg'];
                  const flexes = [2, 1.2, 1, 1.3];
                  return (
                    <View
                      key={url}
                      className="rounded-xl overflow-hidden bg-surface-alt border border-border shadow-sm"
                      style={{
                        flex: flexes[index % flexes.length],
                        transform: [{ rotate: rotations[index % rotations.length] }],
                      }}
                    >
                      <Image source={{ uri: url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                    </View>
                  );
                })}
              </View>
            </View>
          )}

          {/* Past Date Memory Bridge Prompt */}
          {unloggedPastDate && (
            <Pressable
              onPress={() => {
                const dateStr = unloggedPastDate.starts_at.split('T')[0];
                router.push({
                  pathname: '/(tabs)/memory/log' as any,
                  params: {
                    date: dateStr,
                    place_id: unloggedPastDate.place_id || '',
                    title: unloggedPastDate.title,
                  },
                });
              }}
              className="mb-lg bg-secondary-soft rounded-2xl p-base border border-secondary/20 flex-row items-center gap-base shadow-sm active:scale-[0.98] transition-transform duration-200"
            >
              <View className="h-12 w-12 bg-white rounded-full items-center justify-center shadow-sm">
                <ClipboardList size={22} color={tokens.secondary} />
              </View>
              <View className="flex-1">
                <Text className="font-inter-bold text-overline text-secondary uppercase mb-xxs">Log Your Date</Text>
                <Text className="font-inter-semibold text-body text-text" numberOfLines={1}>
                  How was your date at {unloggedPastDate.title}?
                </Text>
                <Text className="font-inter text-caption text-text-muted mt-xxs">
                  Tap to save it as a beautiful memory.
                </Text>
              </View>
            </Pressable>
          )}

          {/* Upcoming Date Card */}
          <View className="mb-lg">
            <Text className="font-inter-bold text-overline text-text-subtle uppercase px-md mb-xs">Upcoming Date</Text>
            {isLoadingNextDate ? (
              <View className="bg-surface rounded-2xl overflow-hidden border border-border shadow-sm">
                <Skeleton className="aspect-[16/9] w-full" />
                <View className="p-base gap-sm">
                  <Skeleton className="h-4 w-24 rounded-md" />
                  <Skeleton className="h-5 w-2/3 rounded-md" />
                </View>
              </View>
            ) : nextDate ? (
              <Pressable
                onPress={() => nextDate.place_id && router.push(`/(tabs)/place-detail/${nextDate.place_id}` as any)}
                className="bg-surface rounded-2xl overflow-hidden border border-border shadow-sm active:scale-[0.98] transition-transform duration-200"
              >
                <View className="aspect-[16/9] w-full bg-surface-alt relative">
                  {nextDate.place?.cover_url ? (
                    <Image source={{ uri: nextDate.place.cover_url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                  ) : (
                    <View className="w-full h-full bg-surface-alt justify-center items-center relative overflow-hidden">
                      {/* Stylized high-fidelity hybrid vector map background lines */}
                      <View className="absolute inset-0 flex-row justify-around opacity-25">
                        <View className="w-px h-full bg-text-subtle/50" />
                        <View className="w-px h-full bg-text-subtle/50" />
                        <View className="w-px h-full bg-text-subtle/50" />
                        <View className="w-px h-full bg-text-subtle/50" />
                      </View>
                      <View className="absolute inset-0 flex-column justify-around opacity-25">
                        <View className="h-px w-full bg-text-subtle/50" />
                        <View className="h-px w-full bg-text-subtle/50" />
                        <View className="h-px w-full bg-text-subtle/50" />
                      </View>
                      <View className="absolute h-4 w-[200%] bg-border/60 rotate-[22deg] top-1/4 left-[-20px] rounded-full" />
                      <View className="absolute h-3 w-[200%] bg-border/40 -rotate-[15deg] top-2/3 left-[-20px] rounded-full" />
                      <View className="absolute h-5 w-[200%] bg-primary-soft/30 rotate-[60deg] top-0 left-[20%] rounded-full" />

                      {/* Cozy custom marker pin */}
                      <View className="items-center justify-center">
                        <View className="h-14 w-14 bg-primary/10 rounded-full items-center justify-center animate-pulse">
                          <View className="h-9 w-9 bg-primary/20 rounded-full items-center justify-center">
                            <View className="h-5 w-5 bg-primary rounded-full border-2 border-white items-center justify-center shadow-md">
                              <View className="h-1.5 w-1.5 bg-white rounded-full" />
                            </View>
                          </View>
                        </View>
                      </View>
                      <Text className="absolute bottom-2 right-2 font-inter text-[8px] tracking-wide text-text-muted bg-white/90 px-xs py-xxs rounded border border-border">
                        Hybrid Map
                      </Text>
                    </View>
                  )}
                  {nextDate.place?.rating ? (
                    <View className="absolute top-base right-base bg-white/95 dark:bg-black/90 px-sm py-xxs rounded-full flex-row items-center gap-xxs shadow-sm">
                      <Star size={12} color="#f59e0b" fill="#f59e0b" />
                      <Text className="font-inter-semibold text-caption text-text">{nextDate.place.rating}</Text>
                    </View>
                  ) : null}
                </View>
                <View className="p-base flex-row justify-between items-start">
                  <View className="flex-1 mr-base">
                    <Text className="font-inter-bold text-overline text-primary uppercase mb-xxs">Date Spot</Text>
                    <Text className="font-inter-bold text-h3 text-text mb-sm" numberOfLines={1}>
                      {nextDate.title}
                    </Text>
                    <View className="flex-row items-center gap-xs text-text-muted">
                      <Calendar size={16} color={tokens.textMuted} />
                      <Text className="font-inter text-label text-text-muted">
                        {format(parseISO(nextDate.starts_at), 'eeee, MMM d · h:mm a')}
                      </Text>
                    </View>
                  </View>
                  <View className="bg-primary-soft text-primary p-md rounded-2xl items-center justify-center">
                    <Coffee size={20} color={tokens.primary} />
                  </View>
                </View>
              </Pressable>
            ) : (
              <View className="bg-surface rounded-2xl border-2 border-dashed border-border p-lg items-center justify-center shadow-sm py-xl">
                <Calendar size={32} color={tokens.textSubtle} className="mb-sm opacity-60" />
                <Text className="font-inter-bold text-body-strong text-text text-center mb-xxs">
                  Your Calendar is Open
                </Text>
                <Text className="font-inter text-caption text-text-muted text-center mb-base max-w-[240px]">
                  No upcoming dates planned yet. Ready to build a new romantic memory?
                </Text>
                <Pressable
                  onPress={() => router.push('/(tabs)/discover' as any)}
                  className="px-lg py-sm items-center justify-center rounded-xl bg-primary active:scale-95 transition-transform duration-150 shadow-sm shadow-primary/10"
                >
                  <Text className="font-inter-semibold text-caption text-white">Find a Spot</Text>
                </Pressable>
              </View>
            )}
          </View>

          {/* Latest Memory Card */}
          <View className="mb-lg">
            <Text className="font-inter-bold text-overline text-text-subtle uppercase px-md mb-xs">Latest Memory</Text>
            {isLoadingLatestMemory ? (
              <View className="bg-surface rounded-2xl p-base border border-border flex-row gap-base shadow-sm">
                <Skeleton className="h-24 w-24 rounded-xl" />
                <View className="flex-1 gap-sm justify-center">
                  <Skeleton className="h-3 w-20 rounded-pill" />
                  <Skeleton className="h-4 w-3/4 rounded-md" />
                  <Skeleton className="h-3 w-1/2 rounded-md" />
                </View>
              </View>
            ) : latestMemory ? (
              <Pressable
                onPress={() => router.push(`/(tabs)/memory/${latestMemory.id}` as any)}
                className="bg-surface rounded-2xl p-base border border-border flex-row gap-base shadow-sm active:scale-[0.98] transition-transform duration-200"
              >
                <View className="h-24 w-24 rounded-xl overflow-hidden bg-surface-alt items-center justify-center flex-shrink-0">
                  {memoryUrl ? (
                    <Image source={{ uri: memoryUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                  ) : (
                    <Camera size={28} color={tokens.textMuted} />
                  )}
                </View>
                <View className="flex-1 justify-center py-xxs">
                  <Text className="font-inter-bold text-overline text-secondary uppercase mb-xxs">Latest Memory</Text>
                  <Text className="font-inter-bold text-body-strong text-text" numberOfLines={1}>
                    {latestMemory.title ?? 'A beautiful memory'}
                  </Text>
                  {latestMemory.note ? (
                    <Text className="font-inter text-label text-text-subtle mt-xs italic" numberOfLines={2}>
                      &quot;{latestMemory.note}&quot;
                    </Text>
                  ) : (
                    <Text className="font-inter text-caption text-text-subtle mt-xs">
                      {format(parseISO(latestMemory.memory_date), 'MMMM d, yyyy')}
                    </Text>
                  )}
                </View>
              </Pressable>
            ) : (
              <View className="bg-surface rounded-2xl border border-border p-lg items-center justify-center shadow-sm">
                <Text className="font-inter text-body text-text-muted text-center mb-base">
                  No memories logged yet. Record your first date spot memory!
                </Text>
                <Pressable
                  onPress={() => router.push('/(tabs)/memory/log' as any)}
                  className="px-lg py-sm items-center justify-center rounded-xl bg-surface-alt border border-border active:scale-95 transition-transform duration-150"
                >
                  <Text className="font-inter-semibold text-caption text-text">Log a Memory</Text>
                </Pressable>
              </View>
            )}
          </View>

          {/* Stats & CTA Bento Section */}
          <View className="flex-row gap-base mb-lg">
            {isLoadingCouple || isLoadingSnaps ? (
              <>
                <View className="flex-1 bg-surface-alt border border-border rounded-2xl p-base aspect-square justify-between">
                  <Skeleton className="h-10 w-10 rounded-full" />
                  <View className="gap-sm">
                    <Skeleton className="h-8 w-14 rounded-md" />
                    <Skeleton className="h-3 w-20 rounded-pill" />
                  </View>
                </View>
                <View className="flex-1 bg-surface-alt border border-border rounded-2xl p-base aspect-square justify-between">
                  <Skeleton className="h-10 w-10 rounded-full" />
                  <View className="gap-sm">
                    <Skeleton className="h-4 w-24 rounded-md" />
                    <Skeleton className="h-3 w-16 rounded-pill" />
                  </View>
                </View>
              </>
            ) : (
              <>
            {/* Streak Card */}
            <Pressable
              onPress={handleStreakPress}
              className="flex-1 bg-surface-alt border border-border rounded-2xl p-base aspect-square justify-between shadow-sm active:scale-[0.98] transition-transform duration-200"
            >
              <View className="h-10 w-10 rounded-full bg-white items-center justify-center shadow-sm">
                <Flame size={20} color="#f97316" fill="#f97316" />
              </View>
              <View>
                <Text className="font-inter-bold text-display text-primary leading-none mb-xxs">
                  {coupleId ? streak : 0}
                </Text>
                <Text className="font-inter-semibold text-caption text-text-muted">Day Streak</Text>
                <Text className="font-inter text-[10px] text-text-subtle mt-xxs">Keep the spark glowing! 🔥</Text>
              </View>
            </Pressable>

            {/* Quick Action Card */}
            <Pressable
              onPress={handleCheckinPress}
              className={[
                'flex-1 border rounded-2xl p-base aspect-square justify-between shadow-sm active:scale-[0.98] transition-transform duration-200',
                partnerSnap
                  ? 'bg-primary-soft border-primary animate-pulse'
                  : mySnap
                  ? 'bg-surface-alt border-border opacity-80'
                  : 'bg-surface border-border',
              ].join(' ')}
            >
              <View className={[
                'h-10 w-10 rounded-full items-center justify-center shadow-sm',
                partnerSnap ? 'bg-primary' : 'bg-secondary-soft',
              ].join(' ')}>
                <Sparkles size={20} color={partnerSnap ? '#ffffff' : tokens.secondary} />
              </View>
              <View>
                <Text className="font-inter-bold text-body-strong text-text mb-xxs">
                  {partnerSnap ? 'Unread Snap! 📸' : mySnap ? 'Snap Shared' : 'Daily Snap'}
                </Text>
                <Text className="font-inter text-caption text-text-subtle mb-xs">
                  {partnerSnap
                    ? 'Tap to reveal moment'
                    : mySnap
                    ? 'Sent to partner'
                    : 'Share a quick moment'}
                </Text>
                <View className="h-1.5 w-full bg-secondary-soft/80 rounded-full overflow-hidden border border-border/40">
                  <View
                    className={[
                      'h-full rounded-full',
                      partnerSnap || mySnap ? 'w-full bg-primary' : 'w-0',
                    ].join(' ')}
                  />
                </View>
              </View>
            </Pressable>
              </>
            )}
          </View>

          {/* Start Swiping CTA */}
          <Pressable
            onPress={() => router.push('/(tabs)/discover' as any)}
            className="w-full bg-primary rounded-2xl p-lg flex-row items-center justify-between active:scale-[0.98] transition-transform duration-200 shadow-md shadow-primary/10"
          >
            <View className="flex-1 mr-base">
              <Text className="font-inter-bold text-h2 text-white leading-tight">Start swiping</Text>
              <Text className="font-inter text-label text-white/80 mt-xxs">Discover new date spots together</Text>
            </View>
            <View className="bg-white/20 h-12 w-12 rounded-full items-center justify-center">
              <ArrowRight size={22} color="#ffffff" />
            </View>
          </Pressable>
      </ScrollView>
    </View>
  );
}
