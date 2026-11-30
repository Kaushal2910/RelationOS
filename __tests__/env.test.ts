/**
 * Environment validation tests (PR 0.3).
 *
 * The guarantee that matters is DEFERRED failure: importing lib/env or
 * lib/supabase with a broken .env must not throw, because a module that throws
 * during import kills the bundle before React mounts — <ErrorBoundary> never
 * renders and the user sees a blank white screen instead of a recovery UI.
 */

type EnvModule = typeof import('../lib/env');
type SupabaseModule = typeof import('../lib/supabase');

// Reassigned per test; the expo-constants mock reads it lazily so each
// jest.resetModules() + import() sees the config for that test.
let mockExtra: Record<string, unknown> = {};

jest.mock('expo-constants', () => ({
  __esModule: true,
  get default() {
    return { expoConfig: { extra: mockExtra } };
  },
}));

// The native AsyncStorage module isn't loadable under jest; the adapter only
// needs the interface (same approach as import-cycle.test.ts).
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

const VALID_CONFIG = {
  supabaseUrl: 'https://test.supabase.co',
  supabaseKey: 'sb_publishable_test_key',
};

// jest.requireActual (not require) keeps the lint rule happy and still honours
// jest.resetModules(): env.ts memoises its parse result per module instance, so
// each test must get a fresh one. Transitive mocks (expo-constants) still apply.
function loadEnv(): EnvModule {
  jest.resetModules();
  return jest.requireActual<EnvModule>('../lib/env');
}

function loadSupabase(): SupabaseModule {
  jest.resetModules();
  return jest.requireActual<SupabaseModule>('../lib/supabase');
}

beforeEach(() => {
  mockExtra = {};
});

/** Captures a thrown error without letting expect() format module namespaces. */
function captureError(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the function to throw');
}

describe('lib/env — happy path', () => {
  it('parses the required Supabase values', async () => {
    mockExtra = { ...VALID_CONFIG };
    const { getEnv } = await loadEnv();

    const env = getEnv();
    expect(env.EXPO_PUBLIC_SUPABASE_URL).toBe(VALID_CONFIG.supabaseUrl);
    expect(env.EXPO_PUBLIC_SUPABASE_KEY).toBe(VALID_CONFIG.supabaseKey);
  });

  it('leaves EXPO_PUBLIC_CDN_URL undefined when it is not configured', async () => {
    mockExtra = { ...VALID_CONFIG };
    const { getEnv } = await loadEnv();
    expect(getEnv().EXPO_PUBLIC_CDN_URL).toBeUndefined();
  });

  it('accepts a valid EXPO_PUBLIC_CDN_URL', async () => {
    mockExtra = { ...VALID_CONFIG, cdnUrl: 'https://cdn.relationos.app' };
    const { getEnv, ENV } = await loadEnv();

    expect(getEnv().EXPO_PUBLIC_CDN_URL).toBe('https://cdn.relationos.app');
    expect(ENV.EXPO_PUBLIC_CDN_URL).toBe('https://cdn.relationos.app');
  });

  it('treats a blank EXPO_PUBLIC_CDN_URL as not configured', async () => {
    mockExtra = { ...VALID_CONFIG, cdnUrl: '   ' };
    const { getEnv } = await loadEnv();
    expect(getEnv().EXPO_PUBLIC_CDN_URL).toBeUndefined();
  });
});

describe('lib/env — optional EXPO_PUBLIC_CDN_URL', () => {
  it('rejects a malformed EXPO_PUBLIC_CDN_URL', async () => {
    mockExtra = { ...VALID_CONFIG, cdnUrl: 'not-a-url' };
    const { getEnv } = await loadEnv();

    expect(() => getEnv()).toThrow('EXPO_PUBLIC_CDN_URL must be a valid URL');
  });

  it('also rejects a non-http(s) EXPO_PUBLIC_CDN_URL', async () => {
    mockExtra = { ...VALID_CONFIG, cdnUrl: 'ftp://cdn.relationos.app' };
    const { getEnv } = await loadEnv();

    expect(() => getEnv()).toThrow(/EXPO_PUBLIC_CDN_URL/);
  });

  it('surfaces the CDN failure on ENV property access too', async () => {
    mockExtra = { ...VALID_CONFIG, cdnUrl: 'nope' };
    const { ENV } = await loadEnv();

    expect(() => ENV.EXPO_PUBLIC_CDN_URL).toThrow('EXPO_PUBLIC_CDN_URL must be a valid URL');
  });
});

describe('lib/env — deferred failure', () => {
  it('does not throw while the module is imported with no config at all', () => {
    mockExtra = {};
    expect(() => loadEnv()).not.toThrow();
  });

  it('throws only when the env is actually read', async () => {
    mockExtra = {};
    const { getEnv, ENV, EnvConfigError } = await loadEnv();

    expect(() => getEnv()).toThrow(EnvConfigError);
    // Both required vars are reported in one message, not one at a time.
    expect(() => getEnv()).toThrow(/EXPO_PUBLIC_SUPABASE_URL/);
    expect(() => getEnv()).toThrow(/EXPO_PUBLIC_SUPABASE_KEY/);
    expect(() => ENV.EXPO_PUBLIC_SUPABASE_URL).toThrow(EnvConfigError);
  });

  it('still rejects a service_role secret in EXPO_PUBLIC_SUPABASE_KEY', async () => {
    mockExtra = { ...VALID_CONFIG, supabaseKey: 'service_role_secret_value' };
    const { getEnv } = await loadEnv();

    expect(() => getEnv()).toThrow(/publishable\/anon key/);
  });

  it('still rejects an EXPO_PUBLIC_SUPABASE_URL that is not a URL', async () => {
    mockExtra = { ...VALID_CONFIG, supabaseUrl: 'test.supabase.co' };
    const { getEnv } = await loadEnv();

    expect(() => getEnv()).toThrow('EXPO_PUBLIC_SUPABASE_URL must be a valid URL');
  });
});

describe('lib/supabase — lazy client', () => {
  it('imports without throwing when the config is invalid', () => {
    mockExtra = {};
    expect(() => loadSupabase()).not.toThrow();
  });

  it('raises the env error on first client access (reachable by ErrorBoundary)', () => {
    mockExtra = {};
    const { supabase } = loadSupabase();

    const fromError = captureError(() => supabase.from('places'));
    expect(fromError.name).toBe('EnvConfigError');
    expect(fromError.message).toMatch(/EXPO_PUBLIC_SUPABASE_URL/);

    const authError = captureError(() => supabase.auth);
    expect(authError.name).toBe('EnvConfigError');
    expect(authError.message).toMatch(/EXPO_PUBLIC_SUPABASE_KEY/);
  });

  it('exposes a working client when the config is valid', () => {
    mockExtra = { ...VALID_CONFIG };
    const { supabase } = loadSupabase();

    expect(typeof supabase.from).toBe('function');
    expect(typeof supabase.auth.getSession).toBe('function');
    // Repeated access must keep returning the same lazily-built instance.
    expect(supabase.auth).toBe(supabase.auth);
  });
});
