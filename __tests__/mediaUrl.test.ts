/**
 * Unit tests for lib/mediaUrl.ts (PR 1.2).
 * Relative venue paths resolve against EXPO_PUBLIC_CDN_URL; legacy absolute
 * https URLs pass through untouched. CDN config is read via the lazy ENV
 * getter, so each case boots a fresh module registry with expo-constants'
 * expoConfig.extra — the same source the app's env validation uses.
 */
type MediaUrlModule = typeof import('../lib/mediaUrl');

// Reassigned per test; the expo-constants mock reads it lazily so each
// jest.resetModules() + require() sees the config for that test.
let mockExtra: Record<string, unknown> = {};

jest.mock('expo-constants', () => ({
  __esModule: true,
  get default() {
    return { expoConfig: { extra: mockExtra } };
  },
}));

function loadResolver(cdnOverride?: Record<string, unknown>): MediaUrlModule {
  mockExtra = { ...BASE_EXTRA, ...cdnOverride };
  jest.resetModules();
  return jest.requireActual<MediaUrlModule>('../lib/mediaUrl');
}

const CDN = 'https://cdn.example.com/storage/v1/object/public';
const httpsUrl = 'https://res.cloudinary.com/demo/kaas.jpg';
// env.ts hard-fails without a valid Supabase config, so every boot includes it.
const BASE_EXTRA = {
  supabaseUrl: 'https://test.supabase.co',
  supabaseKey: 'sb_publishable_test_key',
};

beforeEach(() => {
  mockExtra = {};
});

afterEach(() => {
  jest.resetModules();
});

describe('resolveMediaUrl', () => {
  it('null/empty stays null (placeholder UI handles it)', () => {
    const { resolveMediaUrl } = loadResolver({ cdnUrl: CDN });
    expect(resolveMediaUrl(null)).toBeNull();
    expect(resolveMediaUrl(undefined)).toBeNull();
    expect(resolveMediaUrl('')).toBeNull();
  });

  it('passes legacy https:// URLs through unchanged', () => {
    const { resolveMediaUrl } = loadResolver({ cdnUrl: CDN });
    expect(resolveMediaUrl(httpsUrl)).toBe(httpsUrl);
  });

  it('resolves a relative venue path against the CDN base', () => {
    const { resolveMediaUrl } = loadResolver({ cdnUrl: CDN });
    expect(resolveMediaUrl('venues/pune/kaas.jpg')).toBe(`${CDN}/venues/pune/kaas.jpg`);
  });

  it('strips stray slashes on either side without duplicating them', () => {
    const { resolveMediaUrl } = loadResolver({ cdnUrl: `${CDN}/` });
    expect(resolveMediaUrl('/venues/pune/kaas.jpg')).toBe(`${CDN}/venues/pune/kaas.jpg`);
  });

  it('returns null for relative paths when no CDN is configured', () => {
    const { resolveMediaUrl } = loadResolver();
    expect(resolveMediaUrl('venues/pune/kaas.jpg')).toBeNull();
  });
});
