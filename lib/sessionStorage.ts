import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { logger } from './logger';

/**
 * Supabase auth storage adapter (pre-launch security hardening, 2026-08-09).
 *
 * Native: auth tokens (access + refresh JWTs) are stored in the OS keychain /
 * keystore via expo-secure-store instead of plaintext AsyncStorage. Android's
 * SecureStore value limit is 2048 BYTES and a Supabase session JSON can exceed
 * that, so values are chunked across keys by UTF-8 byte size (MAX_CHUNK_BYTES).
 * Every secure call degrades gracefully to AsyncStorage on any failure (e.g.
 * native module missing — a one-time downgrade flag avoids retry noise), and
 * pre-existing AsyncStorage sessions are migrated on first read so existing
 * users aren't logged out.
 *
 * Web: falls back to AsyncStorage (browser localStorage). Browsers can't mark
 * storage Secure/HttpOnly from JS — the WAF/auth dashboard is the boundary
 * there. Same keys as before → web sessions are untouched.
 */

const NATIVE = Platform.OS !== 'web';

/**
 * Chunk budget in UTF-8 BYTES — Android's SecureStore value limit is 2048
 * bytes. Chunking by chars is unsafe for non-ASCII metadata (a 900-char chunk
 * of CJK text is ~2700 UTF-8 bytes); chunking by bytes is exact. 1800 leaves
 * headroom below the platform limit.
 */
const MAX_CHUNK_BYTES = 1800;
const META_SUFFIX = '.meta';
const CHUNK_SUFFIX = '.chunk';

/** Conservative UTF-8 byte length (surrogate pairs = 4 bytes across 2 units). */
function byteLength(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdfff) bytes += 2; // half of a 4-byte pair
    else bytes += 3;
  }
  return bytes;
}

/** Split a string into code-unit slices whose UTF-8 byte size stays ≤ MAX. */
function chunkByBytes(value: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdfff ? 2 : 3;
    if (bytes > MAX_CHUNK_BYTES) {
      chunks.push(value.slice(start, i));
      start = i;
      bytes = c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdfff ? 2 : 3;
    }
  }
  chunks.push(value.slice(start));
  return chunks;
}

/**
 * Set true when the SecureStore native module is missing/broken so we skip
 * the secure path (and the noisy migration retries) for the rest of the
 * session, matching the previous AsyncStorage-only behavior.
 */
let secureUnavailable = false;

async function readSecure(key: string): Promise<string | null> {
  const metaRaw = await SecureStore.getItemAsync(key + META_SUFFIX);
  if (metaRaw != null) {
    try {
      const { n } = JSON.parse(metaRaw) as { n: number };
      const parts: string[] = [];
      for (let i = 0; i < n; i++) {
        const chunk = await SecureStore.getItemAsync(`${key}${CHUNK_SUFFIX}${i}`);
        if (chunk == null) return null;
        parts.push(chunk);
      }
      return parts.join('');
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

async function clearSecure(key: string): Promise<void> {
  const metaRaw = await SecureStore.getItemAsync(key + META_SUFFIX);
  if (metaRaw != null) {
    try {
      const { n } = JSON.parse(metaRaw) as { n: number };
      for (let i = 0; i < n; i++) {
        await SecureStore.deleteItemAsync(`${key}${CHUNK_SUFFIX}${i}`);
      }
    } catch {
      // meta corrupt — nothing to sweep
    }
    await SecureStore.deleteItemAsync(key + META_SUFFIX);
  }
  await SecureStore.deleteItemAsync(key);
}

async function writeSecure(key: string, value: string): Promise<void> {
  await clearSecure(key);
  const chunks = chunkByBytes(value);
  if (chunks.length === 1) {
    await SecureStore.setItemAsync(key, chunks[0]);
    return;
  }
  await SecureStore.setItemAsync(key + META_SUFFIX, JSON.stringify({ n: chunks.length }));
  for (let i = 0; i < chunks.length; i++) {
    await SecureStore.setItemAsync(`${key}${CHUNK_SUFFIX}${i}`, chunks[i]);
  }
}

/** Storage adapter shape expected by supabase-js `auth.storage`. */
export const supabaseAuthStorage = {
  async getItem(key: string): Promise<string | null> {
    if (!NATIVE || secureUnavailable) return AsyncStorage.getItem(key);

    try {
      const value = await readSecure(key);
      if (value != null) return value;

      // Migration path: sessions persisted before this adapter shipped.
      const legacy = await AsyncStorage.getItem(key);
      if (legacy != null) {
        try {
          await writeSecure(key, legacy);
          await AsyncStorage.removeItem(key);
        } catch (e) {
          logger.warn('[auth-storage] legacy session migration failed', {
            error: e instanceof Error ? e.message : String(e),
          });
        }
        return legacy;
      }
      return null;
    } catch (e) {
      logger.warn('[auth-storage] secure read failed, using AsyncStorage', {
        error: e instanceof Error ? e.message : String(e),
      });
      secureUnavailable = true;
      return AsyncStorage.getItem(key);
    }
  },

  async setItem(key: string, value: string): Promise<void> {
    if (!NATIVE || secureUnavailable) {
      await AsyncStorage.setItem(key, value);
      return;
    }
    try {
      await writeSecure(key, value);
    } catch (e) {
      logger.warn('[auth-storage] secure write failed, using AsyncStorage', {
        error: e instanceof Error ? e.message : String(e),
      });
      secureUnavailable = true;
      await AsyncStorage.setItem(key, value);
    }
  },

  async removeItem(key: string): Promise<void> {
    if (NATIVE && !secureUnavailable) {
      try {
        await clearSecure(key);
      } catch (e) {
        logger.warn('[auth-storage] secure delete failed', {
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    // Also clear any legacy/fallback copy so logout removes everything.
    await AsyncStorage.removeItem(key);
  },
};
