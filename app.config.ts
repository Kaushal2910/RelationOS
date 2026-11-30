import type { ExpoConfig, ConfigContext } from 'expo/config';

// Public config only. The Supabase URL + publishable/anon key are safe to ship
// in the client bundle (RLS is the security boundary). Server secrets never live here.
//
// Both the EAS project id and the OTA URL are derived from this one constant so
// they can never drift apart. See docs/eas-setup.md for the build/update runbook.
const EAS_PROJECT_ID = '7995ab73-741d-4f1b-9c6d-2490057755d2';

// Only EAS Build exports EAS_BUILD_PROFILE. Local (CNG) builds and dev clients
// keep the development aps-environment. Push runtime code is untouched here.
const NOTIFICATIONS_MODE =
  process.env.EAS_BUILD_PROFILE === 'production' ? 'production' : 'development';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'RelationOS',
  slug: 'app-relationos',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'relationos',
  userInterfaceStyle: 'automatic',
  // New Architecture is enabled by default in SDK 57 / RN 0.86 — no flag needed.
  // Top-level `splash` was removed in SDK 57; configured via the expo-splash-screen plugin below.
  ios: {
    // Phone-only layout: declaring iPad support adds the iPad screenshot set and
    // App Review's tablet-layout checks to a UI that is not designed for it.
    supportsTablet: false,
    bundleIdentifier: 'com.relationos.app',
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: 'com.relationos.app',
    adaptiveIcon: {
      backgroundColor: '#FDF8F6',
      foregroundImage: './assets/android-icon-foreground.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
  },
  web: {
    bundler: 'metro',
    output: 'static',
    favicon: './assets/favicon.png',
  },
  // OTA updates (EAS Update). The fingerprint policy keys a runtime version to
  // the binary's native module set, so an update is only ever offered to a build
  // that can actually run it — adding a native module forces a store build
  // instead of shipping a bundle that crashes on launch.
  runtimeVersion: {
    policy: 'fingerprint',
  },
  updates: {
    url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
  },
  plugins: [
    'expo-router',
    'expo-font',
    '@react-native-community/datetimepicker',
    [
      'expo-image-picker',
      {
        cameraPermission: 'Allow RelationOS to take daily snaps and date photos.',
        photosPermission: 'Allow RelationOS to access your photos for memories.',
        // The app never records audio. `false` strips RECORD_AUDIO from the
        // Android manifest and NSMicrophoneUsageDescription from Info.plist,
        // which App Review flags as an unused-permission request.
        microphonePermission: false,
      },
    ],
    [
      'expo-notifications',
      {
        // Maps to the iOS aps-environment entitlement.
        mode: NOTIFICATIONS_MODE,
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'RelationOS uses your location to show distances to nearby date spots.',
        // The app only ever reads a foreground fix to compute a distance; any
        // background/foreground-service permission is a store-review liability.
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
        // Decline the unused "Always" + motion usage strings, which the plugin
        // otherwise writes with generic copy ("Allow $(PRODUCT_NAME) ..."). An
        // unexplained NSLocationAlways* string is an App Review rejection risk.
        locationAlwaysPermission: false,
        locationAlwaysAndWhenInUsePermission: false,
        motionUsagePermission: false,
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        resizeMode: 'contain',
        backgroundColor: '#FDF8F6',
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseKey: process.env.EXPO_PUBLIC_SUPABASE_KEY,
    // Optional: public CDN base for media once Cloudflare is in front of storage.
    cdnUrl: process.env.EXPO_PUBLIC_CDN_URL,
    eas: {
      projectId: EAS_PROJECT_ID,
    },
  },
});
