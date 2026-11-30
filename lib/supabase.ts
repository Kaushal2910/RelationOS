import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { ENV } from './env';
import { supabaseAuthStorage } from './sessionStorage';

// env.ts already throws at import time if config is missing/invalid —
// the check that was here is now fail-fast, not just a warning.

/**
 * Per-request timeout (pre-launch hardening, 2026-08-09). Every Supabase call
 * (queries AND mutations) goes through the client's fetch — capping it means a
 * hung request aborts and surfaces as an error (retry/error UI) instead of an
 * infinite spinner. React Query's `retry: 1` then handles the transient case.
 */
const REQUEST_TIMEOUT_MS = 15_000;

function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return globalThis
    .fetch(input, { ...init, signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

// Client uses the publishable/anon key only — RLS is the real security boundary.
export const supabase = createClient<Database>(
  ENV.EXPO_PUBLIC_SUPABASE_URL,
  ENV.EXPO_PUBLIC_SUPABASE_KEY,
  {
    global: {
      fetch: fetchWithTimeout,
    },
    auth: {
      // SecureStore-backed on native (Keychain/Keystore, chunked + AsyncStorage
      // fallback); AsyncStorage/localStorage on web. See lib/sessionStorage.ts.
      storage: supabaseAuthStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);
