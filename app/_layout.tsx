import '../global.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { Stack, useRouter, useSegments, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { Fraunces_700Bold } from '@expo-google-fonts/fraunces';
import { queryClient } from '../lib/queryClient';
import { supabase } from '../lib/supabase';
import { useTheme } from '../theme/useTheme';
import { useSessionStore } from '../stores/session';
import { useProfile } from '../lib/queries/useProfile';
import { ErrorBoundary } from '../lib/errorBoundary';
import { logger } from '../lib/logger';
import { purgeCoupleScopes } from '../lib/coupleCachePurge';
import * as Notifications from 'expo-notifications';
import {
  ensureNotificationHandler,
  getNotificationRoute,
  registerForPushNotificationsAsync,
} from '../lib/notifications';

SplashScreen.preventAutoHideAsync();

/**
 * Route guard (App_Flow §2). Redirects based on auth + onboarding:
 *   no session            → (auth)/welcome
 *   session, not onboarded → (onboarding)/profile
 *   session, onboarded     → (tabs)
 * Lives inside QueryClientProvider so it can read the profile query.
 */
function AuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const segments = useSegments();
  const session = useSessionStore((s) => s.session);
  const userId = session?.user.id;
  const { data: profile, isLoading: profileLoading } = useProfile(userId);

  useEffect(() => {
    const group = segments[0]; // '(auth)' | '(onboarding)' | '(tabs)' | undefined

    if (!session) {
      if (group !== '(auth)') router.replace('/(auth)/welcome');
      return;
    }

    // Signed in: wait for the profile to load before deciding onboarding state.
    if (profileLoading && !profile) return;

    const onboarded = !!profile?.onboarded_at;
    if (!onboarded) {
      if (group !== '(onboarding)') router.replace('/(onboarding)/profile');
      return;
    }

    // Onboarded → main app. Pairing is opt-in from Profile (App_Flow §2: solo-first,
    // "encouraged but skippable, pair later from Profile"), NOT a gate. Bounce out of
    // (auth)/(onboarding) always, and out of (pairing) once actually paired (covers the
    // live "partner joined" case while the inviter waits passively on the code screen).
    // '/' is the (tabs) index at runtime; generated route types regenerate on `expo start`.
    const paired = !!profile?.couple_id;
    if (group === '(auth)' || group === '(onboarding)') {
      router.replace('/' as unknown as Href);
    } else if ((group as string) === '(pairing)' && paired) {
      router.replace('/' as unknown as Href);
    }
  }, [session, profile, profileLoading, segments, router]);

  // Realtime: notice partner unpairing (the trigger nullifies this user's
  // couple_id). The channel is created ONCE per session — the "was I paired"
  // check reads a ref, so the subscription is NOT torn down and re-created
  // whenever couple_id flips (PR 1.2: that churn dropped events mid-flight).
  const profileCoupleRef = useRef(profile?.couple_id);
  useEffect(() => {
    profileCoupleRef.current = profile?.couple_id;
  }, [profile?.couple_id]);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`profile-unpair-watch-${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${userId}`,
        },
        (payload) => {
          const newCoupleId = (payload.new as { couple_id: string | null }).couple_id;
          if (!newCoupleId && profileCoupleRef.current) {
            // Partner unpaired! Purge every couple-scoped cache (calendar,
            // memories, wishlist, daily_snaps, couple, partner) and revalidate
            // the profile so the route bouncer fires on fresh data.
            purgeCoupleScopes(queryClient);
            queryClient.invalidateQueries({ queryKey: ['profile', userId] });
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

  return (
    <>
      <PushNotifications userId={userId} />
      {children}
    </>
  );
}

/**
 * Push plumbing that needs an authenticated session (migration 0026):
 *  - registers the device token once per signed-in user (non-blocking — a denied
 *    permission or an emulator simply means no pushes, never a blocked UI);
 *  - routes a notification tap (foreground/background listener AND the response
 *    that cold-started the app) through the route allowlist in lib/notifications.
 */
function PushNotifications({ userId }: { userId: string | undefined }) {
  const router = useRouter();

  useEffect(() => {
    if (!userId) return;
    // Fire-and-forget: registration must never delay the first paint.
    void registerForPushNotificationsAsync();
  }, [userId]);

  // Shared across effect re-runs so a cold-start response is not navigated to twice.
  const handledNotificationId = useRef<string | null>(null);

  useEffect(() => {
    ensureNotificationHandler();

    const navigate = (response: Notifications.NotificationResponse | null | undefined) => {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (id && handledNotificationId.current === id) return;
      handledNotificationId.current = id;

      const route = getNotificationRoute(response.notification.request.content.data);
      if (route) router.push(route as unknown as Href);
    };

    // Cold start: the app was launched by tapping a notification.
    Notifications.getLastNotificationResponseAsync()
      .then(navigate)
      .catch((err) => logger.warn('[push] cold-start response unavailable', { error: err }));

    const subscription = Notifications.addNotificationResponseReceivedListener(navigate);
    return () => subscription.remove();
  }, [router]);

  return null;
}

export default function RootLayout() {
  const { scheme, tokens } = useTheme();
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Fraunces_700Bold,
  });

  const setSession = useSessionStore((s) => s.setSession);
  const setBootstrapping = useSessionStore((s) => s.setBootstrapping);
  const isBootstrapping = useSessionStore((s) => s.isBootstrapping);

  // Load the persisted session on boot, then keep it in sync with auth changes.
  // MUST complete (even on error) — otherwise the splash never hides and the app
  // shows a blank white screen (return null branch below). A network-unreachable
  // Supabase URL or corrupted AsyncStorage session can cause getSession() to reject.
  useEffect(() => {
    let cancelled = false;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) return;
        setSession(data.session);
        setBootstrapping(false);
      })
      .catch((err) => {
        if (cancelled) return;
        logger.error('[bootstrap] getSession failed, continuing unauthenticated', err);
        setSession(null);
        setBootstrapping(false);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [setSession, setBootstrapping]);

  const ready = (fontsLoaded || !!fontError) && !isBootstrapping;

  // Fallback safety timeout: Force the app to mount and hide splash screen if loading hangs (e.g. fonts/network)
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      logger.warn('[bootstrap] Ready timeout triggered, forcing app launch');
      setTimedOut(true);
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (ready || timedOut) {
      SplashScreen.hideAsync().catch((err) => {
        logger.error('[bootstrap] Failed to hide splash screen', err);
      });
    }
  }, [ready, timedOut]);

  if (!ready && !timedOut) return null;

  return (
    <ErrorBoundary>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <QueryClientProvider client={queryClient}>
            <StartupHealthCheck />
            <GlobalErrorHandlers />
            <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
            <AuthGate>
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: tokens.bg },
                }}
              />
            </AuthGate>
          </QueryClientProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </ErrorBoundary>
  );
}

/** Root-level health check: emits structured log confirming app initialised. */
function StartupHealthCheck() {
  useEffect(() => {
    logger.info('[health] App initialised', { envValidated: true });
  }, []);
  return null;
}

/**
 * Global unhandled error / promise rejection handlers — catches errors
 * outside the React lifecycle (native module crashes, async leaks).
 */
function GlobalErrorHandlers() {
  useEffect(() => {
    const g = globalThis as any;
    const origHandler = g.ErrorUtils?.getGlobalHandler?.();
    g.ErrorUtils?.setGlobalHandler?.((error: Error, isFatal?: boolean) => {
      logger.error('[global] Unhandled error', error, { isFatal: !!isFatal });
      if (origHandler) origHandler(error, isFatal);
    });
  }, []);
  return null;
}
