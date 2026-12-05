/**
 * Fixed endpoints and keys of the local development stack.
 *
 * These MUST stay in sync with docker-compose.yml (the container topology) and
 * supabase/config.toml (ports). The keys are the well-known Supabase local
 * defaults: they are demo credentials for 127.0.0.1 only, never for a remote
 * project.
 *
 * Why this exists: `supabase status` only knows about containers the Supabase
 * CLI started. When the stack is started with `docker compose` instead
 * (`npm run db:start`), scripts still need the URL and keys, so they fall back
 * to these values.
 */

export const API_PORT = '54321';
export const DB_PORT = '54322';

export const LOCAL_STACK = {
  apiUrl: `http://127.0.0.1:${API_PORT}`,
  dbUrl: `postgresql://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`,
  /**
   * Non-secret key the app ships with (EXPO_PUBLIC_SUPABASE_KEY). The gateway maps
   * it to the anon JWT below.
   */
  publishableKey: 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH',
  /**
   * Legacy JWT keys (anon + service role). The gateway maps publishableKey to the anon
   * JWT, and the service-role JWT replaces the CLI's sb_secret key so the repo carries
   * no sb_secret literal (gitleaks and GitHub push protection flag that shape).
   */
  anonKey:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
  serviceRoleKey:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU',
};
