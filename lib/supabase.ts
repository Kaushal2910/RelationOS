import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { ENV } from './env';

// env.ts already throws at import time if config is missing/invalid —
// the check that was here is now fail-fast, not just a warning.

// Client uses the publishable/anon key only — RLS is the real security boundary.
export const supabase = createClient<Database>(ENV.EXPO_PUBLIC_SUPABASE_URL, ENV.EXPO_PUBLIC_SUPABASE_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
