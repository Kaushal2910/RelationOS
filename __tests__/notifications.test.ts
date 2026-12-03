/**
 * Unit tests for lib/notifications.ts (push notifications, migration 0026).
 *
 * Native modules are mocked: what is under test is this module's contract —
 * simulator guard, permission handling, the `register_push_token` /
 * `unregister_push_token` RPC calls, and the route allowlist that stops a
 * malformed payload from deep-linking anywhere it likes.
 */
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';

import {
  NOTIFICATION_ROUTES,
  ensureNotificationHandler,
  getNotificationRoute,
  registerForPushNotificationsAsync,
  unregisterPushNotificationsAsync,
} from '../lib/notifications';
import { supabase } from '../lib/supabase';

jest.mock('expo-device', () => ({ __esModule: true, isDevice: true }));

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: { extra: { eas: { projectId: 'test-project-id' } } },
    easConfig: null,
  },
}));

jest.mock('expo-notifications', () => ({
  __esModule: true,
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  AndroidImportance: { HIGH: 4 },
}));

jest.mock('../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

jest.mock('../lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const rpc = supabase.rpc as jest.Mock;
const notifications = Notifications as unknown as {
  setNotificationHandler: jest.Mock;
  setNotificationChannelAsync: jest.Mock;
  getPermissionsAsync: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  getExpoPushTokenAsync: jest.Mock;
};
const device = Device as unknown as { isDevice: boolean };

const TOKEN = 'ExponentPushToken[test-token-abc]';
const EXPECTED_PLATFORM = Platform.OS === 'android' ? 'android' : 'ios';

function setDevice(isDevice: boolean): void {
  device.isDevice = isDevice;
}

beforeEach(async () => {
  jest.clearAllMocks();
  setDevice(true);
  // Drain the in-memory token so each test starts from a signed-out device.
  rpc.mockResolvedValue({ data: null, error: null });
  await unregisterPushNotificationsAsync();

  notifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' });
  notifications.requestPermissionsAsync.mockResolvedValue({ status: 'granted' });
  notifications.getExpoPushTokenAsync.mockResolvedValue({ data: TOKEN });
});

// Runs first: the handler is installed once per JS context, so it must be
// asserted before any test has exercised registration.
describe('foreground presentation', () => {
  it('installs the notification handler exactly once', async () => {
    ensureNotificationHandler();
    ensureNotificationHandler();

    expect(notifications.setNotificationHandler).toHaveBeenCalledTimes(1);

    // Foreground banners: a notification that arrives with the app open must
    // still be visible (iOS drops it without a handler).
    const handler = notifications.setNotificationHandler.mock.calls[0][0];
    await expect(handler.handleNotification({})).resolves.toMatchObject({
      shouldShowBanner: true,
      shouldShowList: true,
    });
  });
});

describe('registerForPushNotificationsAsync', () => {
  it('no-ops on a simulator/emulator where push is unavailable', async () => {
    setDevice(false);

    await expect(registerForPushNotificationsAsync()).resolves.toBeNull();

    expect(notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns null when the user denies permission (no token, no RPC)', async () => {
    notifications.getPermissionsAsync.mockResolvedValue({ status: 'undetermined' });
    notifications.requestPermissionsAsync.mockResolvedValue({ status: 'denied' });

    await expect(registerForPushNotificationsAsync()).resolves.toBeNull();

    expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not re-prompt when permission was already granted', async () => {
    await registerForPushNotificationsAsync();

    expect(notifications.getPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('registers the Expo token through the register_push_token RPC', async () => {
    await expect(registerForPushNotificationsAsync()).resolves.toBe(TOKEN);

    expect(notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({
      projectId: 'test-project-id',
    });
    expect(rpc).toHaveBeenCalledWith('register_push_token', {
      p_token: TOKEN,
      p_platform: EXPECTED_PLATFORM,
    });

    // Android needs a high-importance channel, otherwise heads-up banners never show.
    if (Platform.OS === 'android') {
      expect(notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
        'default',
        expect.objectContaining({ importance: 4 }),
      );
    }
  });

  it('swallows RPC failures instead of blocking sign-in', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'network down' } });

    await expect(registerForPushNotificationsAsync()).resolves.toBeNull();
  });
});

describe('unregisterPushNotificationsAsync', () => {
  it("detaches this session's token from the account", async () => {
    await registerForPushNotificationsAsync();
    rpc.mockClear();

    await expect(unregisterPushNotificationsAsync()).resolves.toBeUndefined();

    expect(rpc).toHaveBeenCalledWith('unregister_push_token', { p_token: TOKEN });
  });

  it('never throws when the RPC fails — an offline logout still succeeds', async () => {
    await registerForPushNotificationsAsync();
    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });

    await expect(unregisterPushNotificationsAsync()).resolves.toBeUndefined();
  });

  it('does nothing when no token was registered in this session', async () => {
    await unregisterPushNotificationsAsync();

    expect(rpc).not.toHaveBeenCalled();
  });

  it('clears the cached token so a second call is a no-op', async () => {
    await registerForPushNotificationsAsync();
    await unregisterPushNotificationsAsync();
    rpc.mockClear();

    await unregisterPushNotificationsAsync();

    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('getNotificationRoute', () => {
  it.each(NOTIFICATION_ROUTES)('accepts the allowlisted route %s', (route) => {
    expect(getNotificationRoute({ route })).toBe(route);
  });

  it('rejects routes outside the allowlist', () => {
    expect(getNotificationRoute({ route: '/profile' })).toBeNull();
    expect(getNotificationRoute({ route: '/(tabs)/chat' })).toBeNull();
    expect(getNotificationRoute({ route: 'https://evil.example' })).toBeNull();
    expect(getNotificationRoute({ route: '/(tabs)/wishlist?x=1' })).toBeNull();
  });

  it('rejects malformed payloads', () => {
    expect(getNotificationRoute(null)).toBeNull();
    expect(getNotificationRoute(undefined)).toBeNull();
    expect(getNotificationRoute('/(tabs)')).toBeNull();
    expect(getNotificationRoute({})).toBeNull();
    expect(getNotificationRoute({ route: 42 })).toBeNull();
    expect(getNotificationRoute({ route: null })).toBeNull();
  });
});
