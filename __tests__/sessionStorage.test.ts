/**
 * Unit tests for lib/sessionStorage.ts — the SecureStore-backed Supabase auth
 * storage adapter (pre-launch hardening). Covers byte-aware chunking around
 * Android's 2048-byte SecureStore value limit, round-trips (incl. multibyte
 * content), legacy AsyncStorage migration, full cleanup on remove, and the
 * graceful fallback when the SecureStore native module is unavailable.
 *
 * Runs against the NATIVE path (Platform.OS = ios under jest-expo). The web
 * path (AsyncStorage passthrough) is trivially covered by the same mocks.
 */
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabaseAuthStorage } from '../lib/sessionStorage';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

jest.mock('../lib/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const getItemAsync = SecureStore.getItemAsync as jest.Mock;
const setItemAsync = SecureStore.setItemAsync as jest.Mock;
const deleteItemAsync = SecureStore.deleteItemAsync as jest.Mock;
const asyncGet = AsyncStorage.getItem as jest.Mock;
const asyncSet = AsyncStorage.setItem as jest.Mock;
const asyncRemove = AsyncStorage.removeItem as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('single-value round trip', () => {
  it('writes one key and reads it back', async () => {
    setItemAsync.mockResolvedValue(undefined);
    // readSecure probes k.meta FIRST — mock per-key so the main key answers.
    getItemAsync.mockImplementation(async (key: string) => (key === 'k' ? 'stored-value' : null));

    await supabaseAuthStorage.setItem('k', 'stored-value');
    expect(setItemAsync).toHaveBeenCalledWith('k', 'stored-value');

    await expect(supabaseAuthStorage.getItem('k')).resolves.toBe('stored-value');
  });
});

describe('chunked values (> 1800 bytes)', () => {
  it('splits ASCII values into byte-bounded chunks and reassembles', async () => {
    setItemAsync.mockResolvedValue(undefined);
    const big = 'x'.repeat(3000); // 3000 bytes → 2 chunks (1800 + 1200)

    await supabaseAuthStorage.setItem('k', big);

    expect(setItemAsync).toHaveBeenCalledWith('k.meta', JSON.stringify({ n: 2 }));
    expect(setItemAsync).toHaveBeenCalledWith('k.chunk0', 'x'.repeat(1800));
    expect(setItemAsync).toHaveBeenCalledWith('k.chunk1', 'x'.repeat(1200));

    getItemAsync.mockImplementation(async (key: string) => {
      if (key === 'k.meta') return JSON.stringify({ n: 2 });
      if (key === 'k.chunk0') return 'x'.repeat(1800);
      if (key === 'k.chunk1') return 'x'.repeat(1200);
      return null;
    });
    await expect(supabaseAuthStorage.getItem('k')).resolves.toBe(big);
  });

  it('handles multibyte (emoji/CJK) content without exceeding the byte budget', async () => {
    setItemAsync.mockResolvedValue(undefined);
    const big = '💖'.repeat(600); // 600 × 4 bytes = 2400 bytes → 2 chunks

    await supabaseAuthStorage.setItem('k', big);
    expect(setItemAsync).toHaveBeenCalledWith('k.meta', JSON.stringify({ n: 2 }));

    // Reassemble from chunk mocks (chunk boundaries unknown — read them back).
    const metaCall = setItemAsync.mock.calls.find(([key]) => key === 'k.meta');
    const n = JSON.parse(metaCall[1] as string).n as number;
    const chunks: string[] = [];
    for (let i = 0; i < n; i++) {
      const call = setItemAsync.mock.calls.find(([key]) => key === `k.chunk${i}`);
      chunks[i] = call[1] as string;
      // Each chunk must respect the 2048-byte Android SecureStore limit.
      expect(Buffer.byteLength(chunks[i], 'utf8')).toBeLessThanOrEqual(1800);
    }

    getItemAsync.mockImplementation(async (key: string) => {
      if (key === 'k.meta') return JSON.stringify({ n });
      const idx = key.match(/^k\.chunk(\d+)$/);
      return idx ? chunks[Number(idx[1])] : null;
    });
    await expect(supabaseAuthStorage.getItem('k')).resolves.toBe(big);
  });
});

describe('legacy AsyncStorage migration', () => {
  it('migrates a pre-adapter session into SecureStore and removes the legacy copy', async () => {
    getItemAsync.mockResolvedValue(null); // nothing in SecureStore yet
    asyncGet.mockResolvedValue('legacy-session');
    setItemAsync.mockResolvedValue(undefined);
    asyncRemove.mockResolvedValue(undefined);

    await expect(supabaseAuthStorage.getItem('k')).resolves.toBe('legacy-session');
    expect(setItemAsync).toHaveBeenCalledWith('k', 'legacy-session');
    expect(asyncRemove).toHaveBeenCalledWith('k');
  });

  it('keeps the legacy copy when the secure write fails (no data loss)', async () => {
    getItemAsync.mockResolvedValue(null);
    asyncGet.mockResolvedValue('legacy-session');
    setItemAsync.mockRejectedValue(new Error('keychain full'));

    await expect(supabaseAuthStorage.getItem('k')).resolves.toBe('legacy-session');
    expect(asyncRemove).not.toHaveBeenCalled(); // AsyncStorage copy survives
  });
});

describe('removeItem', () => {
  it('clears chunked keys, meta, the main key AND the AsyncStorage copy', async () => {
    getItemAsync.mockResolvedValue(JSON.stringify({ n: 2 }));
    deleteItemAsync.mockResolvedValue(undefined);
    asyncRemove.mockResolvedValue(undefined);

    await supabaseAuthStorage.removeItem('k');

    expect(deleteItemAsync).toHaveBeenCalledWith('k.chunk0');
    expect(deleteItemAsync).toHaveBeenCalledWith('k.chunk1');
    expect(deleteItemAsync).toHaveBeenCalledWith('k.meta');
    expect(deleteItemAsync).toHaveBeenCalledWith('k');
    expect(asyncRemove).toHaveBeenCalledWith('k');
  });
});

describe('fallback when SecureStore is unavailable', () => {
  it('downgrades to AsyncStorage after the first failure and stays downgraded', async () => {
    getItemAsync.mockRejectedValue(new Error('NativeModule: ExpoSecureStore is null'));
    asyncGet.mockResolvedValue(null);
    asyncSet.mockResolvedValue(undefined);

    await expect(supabaseAuthStorage.getItem('k')).resolves.toBeNull();

    // Flag is now set — setItem must skip SecureStore entirely.
    await supabaseAuthStorage.setItem('k2', 'v');
    expect(setItemAsync).not.toHaveBeenCalled();
    expect(asyncSet).toHaveBeenCalledWith('k2', 'v');
  });
});
