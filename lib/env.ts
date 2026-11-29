import { z } from 'zod';
import Constants from 'expo-constants';

/**
 * Fail-fast environment validation (Production Readiness §1).
 * A missing or malformed env var throws at import time so the app
 * never boots into a broken state. Previously lib/supabase.ts only
 * logged a warning and continued with empty strings.
 *
 * RATIONALE: Zod is already a dependency (package.json) — no new install.
 */

const envSchema = z.object({
  EXPO_PUBLIC_SUPABASE_URL: z.string().url('EXPO_PUBLIC_SUPABASE_URL must be a valid URL'),
  EXPO_PUBLIC_SUPABASE_KEY: z
    .string()
    .min(1, 'EXPO_PUBLIC_SUPABASE_KEY is required')
    .refine((k) => /^sb_publishable_/.test(k) || k.includes('eyJ'), {
      message:
        'EXPO_PUBLIC_SUPABASE_KEY must be a publishable/anon key (not the secret service_role key)',
    }),
});

const extra = Constants.expoConfig?.extra ?? {};

const parsed = envSchema.safeParse({
  EXPO_PUBLIC_SUPABASE_URL: extra.supabaseUrl,
  EXPO_PUBLIC_SUPABASE_KEY: extra.supabaseKey,
});

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  • ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(
    `[env] Invalid configuration — app cannot start:\n${issues}\n\n` +
      'Check your .env file matches .env.example. Restart with `npx expo start -c`.',
  );
}

export const ENV = parsed.data;
