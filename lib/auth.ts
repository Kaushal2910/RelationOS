import { supabase } from './supabase';
import { queryClient } from './queryClient';
import { useDiscoveryStore } from '../stores/discovery';
import { usePairSummaryStore } from '../stores/pairSummary';
import { unregisterPushNotificationsAsync } from './notifications';

/**
 * Thin wrappers around Supabase Auth (P1). Screens call these; the session
 * store is updated reactively via onAuthStateChange in the root layout, so
 * these return only what a screen needs to branch on (e.g. "verify your email").
 */

/**
 * Wipe user-scoped client state (React Query cache + transient zustand stores)
 * so a shared device never serves the previous user's cached data after logout.
 */
function clearClientState(): void {
  queryClient.clear();
  useDiscoveryStore.getState().clearMatch();
  usePairSummaryStore.getState().dismiss();
}

export interface SignUpResult {
  /** True when Supabase created the user but requires email confirmation first. */
  needsEmailVerification: boolean;
}

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName: string,
): Promise<SignUpResult> {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    // Stashed in user_metadata → the 0002 trigger copies it into profiles.display_name.
    options: { data: { display_name: displayName } },
  });
  if (error) throw error;

  // When email confirmation is ON, Supabase returns a user but no session yet.
  const needsEmailVerification = !data.session;
  return { needsEmailVerification };
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  // Detach this device's push token first: `unregister_push_token` needs the
  // caller's identity, which is gone once signOut() completes (and a token left
  // behind would keep delivering the previous user's notifications). It never
  // throws, so an offline logout still works.
  await unregisterPushNotificationsAsync();

  let error: unknown = null;
  try {
    const res = await supabase.auth.signOut();
    if (res.error) error = res.error;
  } finally {
    // Even if the network call fails, drop local caches so nothing sensitive
    // lingers for the next person on this device.
    clearClientState();
  }
  if (error) throw error;
}

/**
 * Best-effort removal of the user's own storage files (memory media, snaps,
 * avatar) BEFORE the account row disappears — RLS storage deletes are
 * impossible once delete_account() removes the auth user. Failures are
 * swallowed: the account deletion still proceeds (residual files can be
 * swept by an admin/manual pass — see MANUAL_TASKS.md).
 */
async function deleteOwnStorageFiles(userId: string): Promise<void> {
  try {
    const [memoriesRes, snapsRes, profileRes] = await Promise.all([
      supabase.from('memories').select('media:memory_media(url)').eq('created_by', userId),
      supabase.from('daily_snaps').select('media_path').eq('sender_id', userId),
      supabase.from('profiles').select('avatar_url').eq('id', userId).maybeSingle(),
    ]);

    const memoryPaths: string[] = (memoriesRes.data ?? [])
      .flatMap((m) => (m.media ?? []).map((x) => x.url))
      .filter((u): u is string => !!u);
    const snapPaths: string[] = (snapsRes.data ?? [])
      .map((s) => s.media_path)
      .filter((p): p is string => !!p);

    if (memoryPaths.length) {
      await supabase.storage.from('memory-media').remove(memoryPaths);
    }
    if (snapPaths.length) {
      await supabase.storage.from('daily-snaps').remove(snapPaths);
    }

    const avatarUrl = profileRes.data?.avatar_url;
    if (avatarUrl) {
      const marker = '/object/public/avatars/';
      const idx = avatarUrl.indexOf(marker);
      if (idx !== -1) {
        const path = avatarUrl.slice(idx + marker.length);
        if (path.startsWith(userId)) {
          await supabase.storage.from('avatars').remove([path]);
        }
      }
    }
  } catch {
    // best-effort only
  }
}

/**
 * GDPR / App Store self-service account deletion (2026-08-09, re-verified in
 * PR 3.2 alongside the legal pages).
 *
 * This is a SERVER-SIDE deletion — there is no client-side-only path left:
 *  1. Unregisters this device's push token (best-effort). It would cascade away
 *     with the auth user anyway, but detaching first means the token can never
 *     receive a queued notification during the round trip, and the device is
 *     reusable immediately.
 *  2. Deletes the user's own storage files (best-effort): RLS storage deletes
 *     are impossible once the auth user is gone, hence files before rows.
 *  3. Calls the definer delete_account() RPC (0020) — hard-deletes the auth
 *     user; the partner's account and the rows they authored survive. The
 *     `delete-account` Edge Function (PR 3.3 / migration 0025) supersedes this
 *     call with a server-side storage sweep once that migration lands; until
 *     then `supabase.functions.invoke('delete-account')` would 404 on every
 *     environment that has not deployed it, so deletion stays on the RPC that
 *     every environment has.
 *  4. Drops the local session + caches (signOut may fail — the server-side
 *     user is already gone, so local cleanup is what matters).
 */
export async function deleteAccount(): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;

  await unregisterPushNotificationsAsync();
  if (userId) await deleteOwnStorageFiles(userId);

  const { error } = await supabase.rpc('delete_account');
  if (error) throw error;

  try {
    await supabase.auth.signOut();
  } catch {
    // user already deleted server-side
  }
  clearClientState();
}

export async function resendVerificationEmail(email: string): Promise<void> {
  const { error } = await supabase.auth.resend({ type: 'signup', email });
  if (error) throw error;
}

/**
 * Send the "reset your password" email. When the user opens the link, Supabase
 * redirects to `redirectTo` with recovery tokens in the URL hash; the
 * reset-password screen picks those up and lets the user choose a new password.
 */
export async function sendPasswordResetEmail(email: string, redirectTo?: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(
    email,
    redirectTo ? { redirectTo } : undefined,
  );
  if (error) throw error;
}

/** Map Supabase auth errors to short, human copy for form-level display. */
export function authErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/invalid login credentials/i.test(msg)) return 'Wrong email or password.';
  if (/email not confirmed/i.test(msg)) return 'Please verify your email first.';
  if (/user already registered/i.test(msg)) return 'That email is already registered.';
  if (/rate limit|too many/i.test(msg)) return 'Too many attempts. Try again in a bit.';
  if (/network|fetch/i.test(msg)) return 'Network issue. Check your connection.';
  return msg || 'Something went wrong. Try again.';
}
