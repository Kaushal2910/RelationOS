import { useMemo, useState } from 'react';
import {
  Text,
  View,
  ScrollView,
  ActivityIndicator,
  Alert,
  Pressable,
  Modal,
  Switch,
  Linking,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { LinearGradient } from 'expo-linear-gradient';
import * as WebBrowser from 'expo-web-browser';
import {
  User,
  ChevronRight,
  Palette,
  Trash2,
  Info,
  LogOut,
  Link2Off,
  Check,
  Flame,
  Moon,
  Shield,
  FileText,
  Scale,
  UserX,
} from 'lucide-react-native';
import { useTheme } from '../../theme/useTheme';
import { useSessionStore } from '../../stores/session';
import { useProfile, useCouple, usePartnerProfile, useUnpair } from '../../lib/queries/useProfile';
import { useBlockPartnerAndUnpair, type ReportReason } from '../../lib/queries/useModeration';
import { signOut, deleteAccount } from '../../lib/auth';
import { TextField } from '../../components/ui/TextField';
import { Button } from '../../components/ui/Button';
import { ReportModal } from '../../components/moderation/ReportModal';
import { DELETE_ACCOUNT_URL, GUIDELINES_URL, PRIVACY_URL, TERMS_URL } from '../../lib/legal';
import { differenceInDays, parseISO, format } from 'date-fns';

/** The published documents, in the order they appear under "Legal". */
const LEGAL_DOCS = [
  { key: 'privacy', label: 'Privacy Policy', url: PRIVACY_URL, icon: Shield },
  { key: 'terms', label: 'Terms of Service', url: TERMS_URL, icon: FileText },
  { key: 'guidelines', label: 'Community Guidelines', url: GUIDELINES_URL, icon: Scale },
] as const;

/** Open a legal document in the in-app browser, falling back to the OS handler. */
function openLegalDocument(url: string): void {
  WebBrowser.openBrowserAsync(url).catch(() => {
    Linking.openURL(url).catch(() => {});
  });
}

/**
 * Profile & Settings screen.
 *
 * Clean single-purpose layout: identity header, connection card (with real
 * partner info, unpair and report/block contextual to the connection), working
 * preferences (appearance toggles, about), legal documents and an account
 * section (log out, delete). No top bar, no placeholder "coming soon" rows.
 *
 * PR 3.2 additions: the three legal documents open in an in-app browser
 * (`expo-web-browser`), "Report & Block Partner" records a block + optional
 * report and unpairs through the 0027 RPC, and account deletion points at the
 * public web page Play Data Safety requires.
 */
export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { tokens } = useTheme();
  const { colorScheme, setColorScheme } = useColorScheme();
  const [matchSystem, setMatchSystem] = useState(true);
  const [darkMode, setDarkMode] = useState(false);
  const session = useSessionStore((s) => s.session);
  const userId = session?.user.id;

  // Profile and couple queries
  const { data: profile, isLoading: isLoadingProfile } = useProfile(userId);
  const coupleId = profile?.couple_id;

  const { data: couple, isLoading: isLoadingCouple } = useCouple(coupleId ?? undefined);
  const { data: partner, isLoading: isLoadingPartner } = usePartnerProfile(
    userId,
    coupleId ?? undefined,
  );

  // Mutations
  const unpair = useUnpair(userId);
  const blockPartner = useBlockPartnerAndUnpair(userId);

  // Report & Block: the sheet is shown after a confirmation step; `blockOnly`
  // skips the reason picker and just records the block + unpair.
  const [reportBlockOpen, setReportBlockOpen] = useState(false);
  const [blocking, setBlocking] = useState(false);

  const runBlock = async (reason: ReportReason | null, details?: string) => {
    setBlocking(true);
    try {
      await blockPartner.mutateAsync({ reason, details });
    } finally {
      setBlocking(false);
    }
  };

  const handleReportBlock = () => {
    Alert.alert(
      'Report & Block Partner?',
      `You will be unpaired from ${partner?.display_name ?? 'your partner'} and they will no longer be able to pair with you. Shared plans and memories disappear for you after 30 days.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block only',
          onPress: () => {
            runBlock(null).catch((err: unknown) =>
              Alert.alert('Could not block', err instanceof Error ? err.message : 'Try again.'),
            );
          },
        },
        { text: 'Report & Block', style: 'destructive', onPress: () => setReportBlockOpen(true) },
      ],
    );
  };

  // Account deletion (typed confirmation, GDPR/App Store self-service)
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);

  const confirmDeleteAccount = async () => {
    if (deleteConfirm.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    try {
      await deleteAccount();
      // deleteAccount() signs out + clears caches; the route guard bounces to (auth).
    } catch (err) {
      Alert.alert(
        'Could not delete account',
        err instanceof Error ? err.message : 'Something went wrong. Try again.',
      );
    } finally {
      setDeleting(false);
      setDeleteModalVisible(false);
      setDeleteConfirm('');
    }
  };

  // Uses last_streak_date (real couples column — regenerated types proved
  // last_snap_at never existed, so the streak silently read undefined).
  const streak = useMemo(() => {
    if (!couple?.last_streak_date) return 0;
    try {
      const days = differenceInDays(new Date(), parseISO(couple.last_streak_date));
      return days <= 1 ? couple.streak_count || 0 : 0;
    } catch {
      return 0;
    }
  }, [couple?.last_streak_date, couple?.streak_count]);

  const handleUnpair = () => {
    Alert.alert(
      'Unpair Connection',
      'Are you sure you want to unpair? You will lose access to your shared wishlist, calendar plans, and memory logs.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unpair',
          style: 'destructive',
          onPress: () => {
            unpair.mutate(undefined, {
              onError: (err) =>
                Alert.alert('Error', err instanceof Error ? err.message : 'Failed to unpair'),
            });
          },
        },
      ],
    );
  };

  // Appearance: "Match system" switch + a Dark Mode switch that takes over
  // when system matching is off. Persisted for the session via nativewind.
  const handleMatchSystem = (value: boolean) => {
    setMatchSystem(value);
    if (value) setColorScheme('system');
    else setColorScheme(colorScheme === 'dark' ? 'dark' : 'light');
  };

  const handleDarkMode = (value: boolean) => {
    setDarkMode(value);
    setMatchSystem(false);
    setColorScheme(value ? 'dark' : 'light');
  };

  const isLoading = isLoadingProfile || isLoadingCouple || isLoadingPartner || unpair.isPending;

  const pairedSince = couple?.paired_at
    ? (() => {
        try {
          return format(parseISO(couple.paired_at), 'MMMM yyyy');
        } catch {
          return null;
        }
      })()
    : null;

  return (
    <View className="flex-1 bg-bg" style={{ paddingTop: insets.top }}>
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={tokens.primary} />
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 24,
            paddingBottom: insets.bottom + 100,
          }}
          showsVerticalScrollIndicator={false}
        >
          {/* Profile Header */}
          <View className="mb-xl items-center">
            <View className="relative mb-md items-center justify-center">
              {/* Gradient halo behind the avatar (primary → secondary) */}
              <LinearGradient
                colors={[tokens.primary, tokens.secondary]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  position: 'absolute',
                  left: -20,
                  top: -20,
                  width: 136,
                  height: 136,
                  borderRadius: 68,
                  shadowColor: tokens.primary,
                  shadowOpacity: 0.35,
                  shadowRadius: 16,
                  shadowOffset: { width: 0, height: 6 },
                  elevation: 8,
                }}
              />
              <View className="h-24 w-24 items-center justify-center overflow-hidden rounded-full border-4 border-white bg-surface-alt shadow-md">
                {profile?.avatar_url ? (
                  <Image
                    source={{ uri: profile.avatar_url }}
                    style={{ width: '100%', height: '100%' }}
                    contentFit="cover"
                  />
                ) : (
                  <User size={48} color={tokens.textMuted} />
                )}
              </View>
              <View className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-primary shadow-sm">
                <Check size={14} color="#ffffff" strokeWidth={3} />
              </View>
            </View>

            <View className="items-center">
              <Text className="font-inter-bold text-h1 text-text">
                {profile?.display_name ?? 'Your Name'}
              </Text>
              <Text className="mt-xxs font-sans text-body text-text-muted">
                {profile?.city ?? 'Pune'}
              </Text>
              <Pressable
                onPress={() => router.push('/profile/edit' as any)}
                className="mt-base rounded-full border border-primary px-6 py-2 transition-transform duration-150 active:scale-95 active:bg-primary-soft"
              >
                <Text className="font-inter-semibold text-caption text-primary">Edit Profile</Text>
              </Pressable>
            </View>
          </View>

          {/* Group 1: Connection & Partner */}
          <View className="mb-base">
            <Text className="mb-xs px-md font-inter-bold text-overline uppercase text-text-subtle">
              Connection
            </Text>
            <View className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
              {coupleId ? (
                <>
                  {/* Partner card — real status, not placeholder copy */}
                  <View className="flex-row items-center gap-md p-base">
                    <View className="h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-surface-alt">
                      {partner?.avatar_url ? (
                        <Image
                          source={{ uri: partner.avatar_url }}
                          style={{ width: '100%', height: '100%' }}
                          contentFit="cover"
                        />
                      ) : (
                        <User size={26} color={tokens.textMuted} />
                      )}
                    </View>
                    <View className="flex-1">
                      <Text className="font-inter-bold text-body-strong text-text">
                        {partner?.display_name ?? 'Partner Name'}
                      </Text>
                      <View className="mt-xxs flex-row flex-wrap items-center gap-xs">
                        <View className="h-2 w-2 rounded-full bg-like" />
                        <Text className="font-inter text-caption text-text-muted">Connected</Text>
                        {streak > 0 ? (
                          <View className="gap-xxs flex-row items-center">
                            <Flame size={13} color={tokens.primary} fill={tokens.primary} />
                            <Text className="font-inter-medium text-caption text-primary">
                              {streak}-day streak
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      {pairedSince ? (
                        <Text className="font-inter mt-xxs text-caption text-text-subtle">
                          Together since {pairedSince}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Unpair — contextual to the connection, kept neutral */}
                  <Pressable
                    onPress={handleUnpair}
                    className="flex-row items-center gap-md border-t border-border/50 p-base transition-colors active:bg-surface-alt"
                  >
                    <Link2Off size={18} color={tokens.textMuted} />
                    <Text className="font-inter text-body text-text">Unpair Connection</Text>
                  </Pressable>

                  {/* Report & Block — Apple 1.2 requires it next to the account
                      you interact with, not buried in a settings submenu. */}
                  <Pressable
                    onPress={handleReportBlock}
                    disabled={blocking}
                    accessibilityRole="button"
                    accessibilityLabel="Report and block partner"
                    className="flex-row items-center gap-md border-t border-border/50 p-base transition-colors active:bg-surface-alt"
                  >
                    <UserX size={18} color={tokens.pass} />
                    <Text className="font-inter text-body text-pass">
                      Report &amp; Block Partner
                    </Text>
                  </Pressable>
                </>
              ) : (
                <View className="items-center p-base">
                  <Text className="font-inter mb-sm text-center text-caption text-text-muted">
                    No partner connected. Pair now to sync swipe wishlists!
                  </Text>
                  <Pressable
                    onPress={() => router.push('/(pairing)/pairing' as any)}
                    className="flex-row items-center rounded-xl bg-primary px-base py-sm transition-transform duration-150 active:scale-95"
                  >
                    <Text className="font-inter-semibold text-caption text-white">
                      Connect Partner
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          </View>

          {/* Group 2: Preferences */}
          <View className="mb-base">
            <Text className="mb-xs px-md font-inter-bold text-overline uppercase text-text-subtle">
              Preferences
            </Text>
            <View className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
              {/* Match system appearance */}
              <View className="flex-row items-center justify-between border-b border-border/50 p-base">
                <View className="flex-1 flex-row items-center gap-md">
                  <Palette size={20} color={tokens.primary} />
                  <View className="flex-1">
                    <Text className="font-inter text-body text-text">Match system</Text>
                    <Text className="font-inter text-caption text-text-subtle">
                      Follow your device&apos;s light or dark setting
                    </Text>
                  </View>
                </View>
                <Switch
                  value={matchSystem}
                  onValueChange={handleMatchSystem}
                  trackColor={{ true: tokens.primary, false: tokens.border }}
                  thumbColor="#FFFFFF"
                />
              </View>

              {/* Dark mode override */}
              <View className="flex-row items-center justify-between border-b border-border/50 p-base">
                <View className="flex-1 flex-row items-center gap-md">
                  <Moon size={20} color={tokens.primary} opacity={matchSystem ? 0.35 : 1} />
                  <Text
                    className={`font-inter text-body ${matchSystem ? 'text-text-subtle' : 'text-text'}`}
                  >
                    Dark mode
                  </Text>
                </View>
                <Switch
                  value={darkMode}
                  disabled={matchSystem}
                  onValueChange={handleDarkMode}
                  trackColor={{ true: tokens.primary, false: tokens.border }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <Pressable
                onPress={() =>
                  Alert.alert(
                    'About',
                    'v1.0.0\n\nBuilt with ❤️ for couples to explore, share, and cherish moments together.',
                  )
                }
                className="flex-row items-center justify-between p-base transition-colors active:bg-surface-alt"
              >
                <View className="flex-row items-center gap-md">
                  <Info size={20} color={tokens.primary} />
                  <Text className="font-inter text-body text-text">About</Text>
                </View>
                <View className="gap-xxs flex-row items-center">
                  <Text className="font-inter text-caption text-text-subtle">v1.0.0</Text>
                  <ChevronRight size={18} color={tokens.textSubtle} />
                </View>
              </Pressable>
            </View>
          </View>

          {/* Group 3: Legal — the published documents, opened in-app */}
          <View className="mb-base">
            <Text className="mb-xs px-md font-inter-bold text-overline uppercase text-text-subtle">
              Legal
            </Text>
            <View className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
              {LEGAL_DOCS.map((doc, index) => {
                const Icon = doc.icon;
                return (
                  <Pressable
                    key={doc.key}
                    onPress={() => openLegalDocument(doc.url)}
                    accessibilityRole="link"
                    accessibilityLabel={doc.label}
                    className={[
                      'flex-row items-center justify-between p-base transition-colors active:bg-surface-alt',
                      index < LEGAL_DOCS.length - 1 ? 'border-b border-border/50' : '',
                    ].join(' ')}
                  >
                    <View className="flex-row items-center gap-md">
                      <Icon size={20} color={tokens.primary} />
                      <Text className="font-inter text-body text-text">{doc.label}</Text>
                    </View>
                    <ChevronRight size={18} color={tokens.textSubtle} />
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Group 4: Account */}
          <View className="mb-base">
            <Text className="mb-xs px-md font-inter-bold text-overline uppercase text-text-subtle">
              Account
            </Text>
            <View className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
              <Pressable
                onPress={() =>
                  signOut().catch(() => {
                    /* cache already cleared; guard bounces to (auth) */
                  })
                }
                className="flex-row items-center justify-between border-b border-border/50 p-base transition-colors active:bg-surface-alt"
              >
                <View className="flex-row items-center gap-md">
                  <LogOut size={20} color={tokens.primary} />
                  <Text className="font-inter text-body text-text">Log out</Text>
                </View>
                <ChevronRight size={18} color={tokens.textSubtle} />
              </Pressable>
              <Pressable
                onPress={() => setDeleteModalVisible(true)}
                className="flex-row items-center justify-between p-base transition-colors active:bg-surface-alt"
              >
                <View className="flex-row items-center gap-md">
                  <Trash2 size={20} color={tokens.pass} />
                  <Text className="font-inter-semibold text-body text-pass">Delete Account</Text>
                </View>
                <ChevronRight size={18} color={tokens.textSubtle} />
              </Pressable>
            </View>
            <Text className="font-inter mt-xs px-md text-caption text-text-subtle">
              Deleting your account permanently removes your data. This cannot be undone.
            </Text>
          </View>
        </ScrollView>
      )}

      {/* Report & Block sheet — the reason picker for the confirmed block */}
      <ReportModal
        visible={reportBlockOpen}
        onClose={() => setReportBlockOpen(false)}
        title="Report & Block partner"
        subtitle="Blocking unpairs you both and stops them re-pairing with your code. Tell us what happened so we can review it."
        submitLabel="Report & Block"
        onSubmit={async (reason, details) => {
          await runBlock(reason, details);
        }}
      />

      {/* Delete Account — typed confirmation (GDPR / App Store) */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteModalVisible(false)}
      >
        <View className="flex-1 items-center justify-center bg-black/60 p-base">
          <View className="w-full max-w-[360px] rounded-2xl border border-border bg-surface p-lg shadow-lg">
            <Text className="mb-xs font-inter-bold text-h2 text-text">Delete Account?</Text>
            <Text className="mb-sm font-sans text-body text-text-muted">
              This permanently deletes your account, your photos, and the memories and plans you
              created. Your partner&apos;s account and the memories they made are never touched.
              This cannot be undone.
            </Text>
            <Text className="mb-sm font-sans text-caption text-text-muted">
              Type DELETE to confirm:
            </Text>
            <TextField
              label="Confirmation"
              value={deleteConfirm}
              onChangeText={setDeleteConfirm}
              placeholder="DELETE"
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <Pressable
              onPress={() => openLegalDocument(DELETE_ACCOUNT_URL)}
              accessibilityRole="link"
              accessibilityLabel="Account deletion policy"
              className="mb-sm self-start"
            >
              <Text className="font-inter-medium text-caption text-primary underline">
                How deletion works
              </Text>
            </Pressable>
            <View className="mt-base gap-sm">
              <Button
                label="Delete my account"
                onPress={confirmDeleteAccount}
                disabled={deleteConfirm.trim().toUpperCase() !== 'DELETE' || deleting}
                loading={deleting}
              />
              <Button
                label="Cancel"
                variant="ghost"
                onPress={() => {
                  setDeleteModalVisible(false);
                  setDeleteConfirm('');
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
