import 'react-native-url-polyfill/auto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { getEnv } from './env';
import { supabaseAuthStorage } from './sessionStorage';

// Env validation is deferred to first use (see lib/env.ts) so a misconfigured
// .env reaches <ErrorBoundary> instead of crashing the bundle at import time.
// That only works if this module also stops reading the env at import time, so
// the client is built on first property access below.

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

let client: SupabaseClient<Database> | null = null;

/** Builds the client on first use; throws `EnvConfigError` if config is invalid. */
function getClient(): SupabaseClient<Database> {
  if (!client) {
    const env = getEnv();
    // Client uses the publishable/anon key only — RLS is the real security boundary.
    client = createClient<Database>(env.EXPO_PUBLIC_SUPABASE_URL, env.EXPO_PUBLIC_SUPABASE_KEY, {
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
    });
  }
  return client;
}

/**
 * Proxy over the lazily-created client: every existing call site
 * (`supabase.from(...)`, `supabase.auth.*`, `supabase.channel(...)`) keeps its
 * exact shape, and methods stay bound to the real instance.
 */
export const supabase: SupabaseClient<Database> = new Proxy({} as SupabaseClient<Database>, {
  get(_target, property) {
    const instance = getClient();
    const value = Reflect.get(instance, property);
    return typeof value === 'function' ? value.bind(instance) : value;
  },
});
