import { supabase } from './supabase';

/**
 * Pairing (P2, RPC-backed from migrations 0023/0024). Thin wrappers, same
 * shape as lib/auth.ts. Screens call these; the route guard reacts to
 * profile.couple_id changing after a successful pair.
 */

export interface GeneratedInvite {
  code: string;
  coupleId: string;
}

/**
 * Mint (or reuse) this user's pending invite code via the definer
 * `create_invite_code` RPC (0023): the code, its 7-day expiry and the pending
 * couple row are all managed server-side — the client never guesses codes
 * with Math.random() or writes invite_codes directly anymore. Safe to call
 * twice: the RPC re-opens the same pending couple/code window instead of
 * minting duplicates.
 */
export async function generateInviteCode(userId: string): Promise<GeneratedInvite> {
  const { data, error } = await supabase.rpc('create_invite_code');
  if (error) throw error;
  const row = data?.[0];
  if (!row?.code || !row.couple_id) {
    throw new Error('Could not generate a code. Try again.');
  }
  // `userId` no longer participates (the RPC is auth.uid()-scoped); kept for
  // call-site stability.
  void userId;
  return { code: row.code, coupleId: row.couple_id };
}

/**
 * The structured failure codes `redeem_invite_code` can return.
 *
 * `blocked` arrives with 0027: a block in EITHER direction vetoes pairing, so a
 * fresh code from someone you blocked (or who blocked you) no longer works.
 */
export type RedeemErrorCode =
  | 'rate_limited'
  | 'expired'
  | 'invalid'
  | 'already_paired'
  | 'self_code'
  | 'already_used'
  | 'blocked';

/** Human copy for every redeem failure code (tests pin these). */
export const REDEEM_ERROR_COPY: Record<RedeemErrorCode, string> = {
  rate_limited: 'Too many attempts. Wait a minute and try again.',
  expired: 'That code has expired. Ask your partner for a new one.',
  invalid: "That code doesn't exist. Check the letters and try again.",
  already_paired: "You're already paired with someone.",
  self_code: "That's your own code — share it with your partner instead.",
  already_used: 'That code has already been used.',
  blocked:
    "You can't pair with this person. One of you has blocked the other — unblock them to reconnect.",
};

function copyForError(raw: string): string {
  if (raw in REDEEM_ERROR_COPY) return REDEEM_ERROR_COPY[raw as RedeemErrorCode];
  return raw; // unknown code — show it so the mapping stays debuggable
}

/**
 * Redeem a partner's code via the definer `redeem_invite_code` RPC (0024).
 * Failed attempts come back as a structured `{ ok, error }` result (no
 * exception), so they are surfaced here as `Error`s whose message is already
 * the user-facing copy — `pairingErrorMessage` passes them straight through.
 */
export async function redeemInviteCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('redeem_invite_code', {
    p_code: code.trim().toUpperCase(),
  });
  if (error) throw error;
  // Returns: Json ⇒ PostgREST hands back the JSON object itself (not an array).
  const result = data as { ok: boolean; couple_id?: string; error?: string } | null;
  if (!result?.ok || !result.couple_id) {
    throw new Error(copyForError(result?.error ?? 'invalid'));
  }
  return result.couple_id;
}

/**
 * Merge this user's solo data into the freshly-activated couple (0015):
 * future solo plans become shared, common likes auto-match. Memories stay
 * private. Returns the number of new common matches (drives the summary
 * popup). Safe to call from both devices — everything is scoped to the
 * caller's own rows and the couple-match insert is idempotent.
 */
export async function mergeSoloData(): Promise<number> {
  const { data, error } = await supabase.rpc('merge_solo_data_on_pair');
  if (error) throw error;
  return (data as number) ?? 0;
}

/** Mark "pair later" so the route guard stops routing the user to pairing. */
export async function skipPairing(userId: string): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ pairing_skipped_at: new Date().toISOString() })
    .eq('id', userId);
  if (error) throw error;
}

/** Map redeem_invite_code failures to short, human copy. */
export function pairingErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // { ok, error }-style failures already carry the final copy — find it.
  for (const copy of Object.values(REDEEM_ERROR_COPY)) {
    if (copy === msg) return copy;
  }
  // Legacy fallbacks for transport-level errors (network down etc.).
  for (const key of Object.keys(REDEEM_ERROR_COPY) as RedeemErrorCode[]) {
    if (new RegExp(`${key.replace(/_/g, '[ _]')}`, 'i').test(msg)) {
      return REDEEM_ERROR_COPY[key];
    }
  }
  if (/too many/i.test(msg)) return REDEEM_ERROR_COPY.rate_limited;
  if (/network|fetch/i.test(msg)) return 'Network issue. Check your connection.';
  return 'Could not pair. Try again.';
}
