import { z } from 'zod';
import Constants from 'expo-constants';

/**
 * Environment validation (Production Readiness §1).
 *
 * Values are parsed once, but a failure is deliberately NOT thrown while this
 * module is being imported. A module that throws during import aborts the JS
 * bundle before React mounts, so <ErrorBoundary> never gets the chance to render
 * its recovery UI and the user is left staring at a blank white screen.
 *
 * Instead the parse result is memoised and the failure is raised on the first
 * read (`getEnv()` / any `ENV.*` access). Those reads always happen from render
 * or an effect, where React error boundaries do apply — so a missing or
 * malformed env var now produces "Something went wrong" with a Try Again button.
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
  // Optional: public CDN base once media is served through a CDN. z.string().url()
  // accepts any scheme (ftp://, file://), so the http(s) scheme is enforced here.
  EXPO_PUBLIC_CDN_URL: z
    .string()
    .url('EXPO_PUBLIC_CDN_URL must be a valid URL')
    .refine((value) => /^https?:\/\//i.test(value), {
      message: 'EXPO_PUBLIC_CDN_URL must be an http(s) URL',
    })
    .optional(),
});

export type Env = z.infer<typeof envSchema>;

/** Raised on first *use* of an invalid environment (never on import). */
export class EnvConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvConfigError';
  }
}

/**
 * An unset `EXPO_PUBLIC_*` var is `undefined`; a blank line in .env arrives as
 * `''`. Both mean "not configured" for optional values.
 */
function blankToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

let cached: ReturnType<typeof envSchema.safeParse> | null = null;

function parseEnv(): ReturnType<typeof envSchema.safeParse> {
  if (cached) return cached;
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  cached = envSchema.safeParse({
    EXPO_PUBLIC_SUPABASE_URL: blankToUndefined(extra.supabaseUrl),
    EXPO_PUBLIC_SUPABASE_KEY: blankToUndefined(extra.supabaseKey),
    EXPO_PUBLIC_CDN_URL: blankToUndefined(extra.cdnUrl),
  });
  return cached;
}

/** Validated env, or an `EnvConfigError` describing every problem found. */
export function getEnv(): Env {
  const parsed = parseEnv();
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  • ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new EnvConfigError(
      `[env] Invalid configuration — app cannot start:\n${issues}\n\n` +
        'Check your .env file matches .env.example. Restart with `npx expo start -c`.',
    );
  }
  return parsed.data;
}

/**
 * Lazy, read-only view of the validated env. Exposed as getters (rather than a
 * plain object) so existing `ENV.EXPO_PUBLIC_SUPABASE_URL` call sites keep
 * working while validation errors surface at first access.
 */
export const ENV: Env = {
  get EXPO_PUBLIC_SUPABASE_URL() {
    return getEnv().EXPO_PUBLIC_SUPABASE_URL;
  },
  get EXPO_PUBLIC_SUPABASE_KEY() {
    return getEnv().EXPO_PUBLIC_SUPABASE_KEY;
  },
  get EXPO_PUBLIC_CDN_URL() {
    return getEnv().EXPO_PUBLIC_CDN_URL;
  },
};
