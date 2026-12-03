/**
 * Push notifications (migration 0026 + `push-dispatch` Edge Function).
 *
 * The device token is the only thing this module owns; delivery is decided
 * server-side (`get_partner_push_tokens`) and the lockscreen copy is deliberately
 * generic. Two rules keep the shared-device case honest:
 *
 *  1. Tokens are registered through the `register_push_token` RPC, which upserts
 *     by token value — signing in as somebody else on the same phone *moves* the
 *     token instead of leaving the previous account subscribed.
 *  2. The current token is cached in memory so logout can unregister it before
 *     the session disappears (see lib/auth.ts).
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';
import { logger } from './logger';

/** Android channel id. High importance = heads-up banner, not a silent tray row. */
const ANDROID_CHANNEL_ID = 'default';

/**
 * The only routes a notification payload may navigate to. Anything else is
 * ignored, so a malformed (or hostile) payload cannot deep-link the user into an
 * arbitrary screen.
 */
export const NOTIFICATION_ROUTES = ['/(tabs)', '/(tabs)/wishlist', '/(tabs)/calendar'] as const;

export type NotificationRoute = (typeof NOTIFICATION_ROUTES)[number];

/** Token registered by this app session — used for logout cleanup. */
let currentPushToken: string | null = null;
let handlerConfigured = false;

/**
 * Foreground presentation: without a handler, a notification that arrives while
 * the app is open is silently dropped on iOS.
 */
export function ensureNotificationHandler(): void {
  if (handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

function getProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as
    { eas?: { projectId?: string }; projectId?: string } | undefined;
  return extra?.eas?.projectId ?? extra?.projectId ?? Constants.easConfig?.projectId ?? undefined;
}

/** Requests permission, creates the Android channel and returns the Expo token. */
async function resolveDeviceToken(): Promise<string | null> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: 'Default',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
    });
  }

  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }
  // Denied is a normal answer: the app keeps working, just without pushes.
  if (status !== 'granted') return null;

  const projectId = getProjectId();
  if (!projectId) {
    logger.warn('[push] no EAS projectId configured, skipping token registration');
    return null;
  }

  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  return typeof data === 'string' && data.length > 0 ? data : null;
}

/**
 * Best-effort registration: never throws, so a failed push setup can never block
 * sign-in or app start. Returns the registered token (or null when push is
 * unavailable: simulator, permission denied, no projectId, offline RPC).
 */
export async function registerForPushNotificationsAsync(): Promise<string | null> {
  try {
    // Simulators/emulators have no push capability — asking for a token there
    // throws on Android and returns a dummy on iOS.
    if (!Device.isDevice) return null;

    ensureNotificationHandler();

    const token = await resolveDeviceToken();
    if (!token) return null;

    const platform = Platform.OS === 'android' ? 'android' : 'ios';
    const { error } = await supabase.rpc('register_push_token', {
      p_token: token,
      p_platform: platform,
    });
    if (error) throw error;

    currentPushToken = token;
    return token;
  } catch (error) {
    logger.warn('[push] registration failed (continuing without push)', { error });
    return null;
  }
}

/**
 * Called BEFORE `supabase.auth.signOut()`: the RPC needs the caller's identity,
 * and the row must not be left pointing at a device nobody is signed in on.
 * Swallows every failure — an offline logout still has to succeed.
 */
export async function unregisterPushNotificationsAsync(): Promise<void> {
  const token = currentPushToken;
  if (!token) return;

  try {
    const { error } = await supabase.rpc('unregister_push_token', { p_token: token });
    if (error) throw error;
  } catch (error) {
    logger.warn('[push] unregister failed (logout continues)', { error });
  } finally {
    currentPushToken = null;
  }
}

/**
 * Extracts and validates the target route from a notification payload. Returns
 * null for anything outside `NOTIFICATION_ROUTES` (including a missing payload),
 * so the caller can skip navigation instead of guessing.
 */
export function getNotificationRoute(data: unknown): NotificationRoute | null {
  if (!data || typeof data !== 'object') return null;
  const route = (data as { route?: unknown }).route;
  if (typeof route !== 'string') return null;
  return (NOTIFICATION_ROUTES as readonly string[]).includes(route)
    ? (route as NotificationRoute)
    : null;
}
