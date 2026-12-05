import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { purgeCoupleScopes } from '../coupleCachePurge';
import { profileKeys } from './useProfile';

/**
 * UGC moderation (migration 0027, PR 3.2).
 *
 * Apple Guideline 1.2 / Google Play UGC policy require reporting and blocking
 * to be reachable from anywhere content appears, and both must be enforced
 * server-side:
 *   • `content_reports` rows are inserted with the caller's own id (RLS
 *     with-check) and are immutable afterwards;
 *   • blocking the partner also unpairs, via the `block_partner_and_unpair`
 *     definer RPC, so shared data follows the same 30-day retention as a
 *     normal unpair.
 */

/** What a report can point at (`content_reports.target_type`). */
export type ReportTargetType = 'place' | 'memory' | 'daily_snap' | 'user';

/** Why something is being reported (`content_reports.reason`). */
export type ReportReason =
  'inappropriate' | 'harassment' | 'spam' | 'inaccurate' | 'privacy' | 'other';

/** Target-independent reason list, ordered by review priority. */
export const REPORT_REASONS: readonly ReportReason[] = [
  'inappropriate',
  'harassment',
  'spam',
  'inaccurate',
  'privacy',
  'other',
] as const;

/**
 * User-facing pills. Copy is deliberately short: the modal shows them as
 * horizontally scrolling chips, so anything longer than ~18 chars wraps badly.
 */
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  inappropriate: 'Inappropriate',
  harassment: 'Harassment',
  spam: 'Spam',
  inaccurate: 'Inaccurate info',
  privacy: 'Privacy',
  other: 'Something else',
};

/** `content_reports.details` cap — mirrors the column's CHECK constraint. */
export const REPORT_DETAILS_MAX = 500;

export const moderationKeys = {
  /** This user's own reports (nothing else is readable under RLS). */
  mine: (userId: string | undefined) => ['content_reports', userId] as const,
  /** The caller's own block list. */
  blocks: (userId: string | undefined) => ['user_blocks', userId] as const,
};

export interface SubmitReportInput {
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  /** Optional free text; trimmed and dropped when empty. */
  details?: string | null;
}

/** Normalise the free-text field the way the modal and the RPC both expect. */
export function normalizeReportDetails(details: string | null | undefined): string | null {
  const trimmed = (details ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Client-side validation for the report sheet. The database enforces the same
 * rules (NOT NULL reason, 500-char details), but failing locally keeps the
 * error next to the field instead of surfacing a PostgREST message.
 *
 * @returns a user-facing error, or null when the draft is submittable.
 */
export function reportDraftError(
  reason: ReportReason | null,
  details: string | null | undefined,
): string | null {
  if (!reason) return 'Pick a reason so we know what to look at.';
  if (!REPORT_REASONS.includes(reason)) return 'Pick one of the listed reasons.';
  const normalized = normalizeReportDetails(details);
  if (normalized && normalized.length > REPORT_DETAILS_MAX) {
    return `Keep the details under ${REPORT_DETAILS_MAX} characters.`;
  }
  return null;
}

/**
 * File a report. `reporter_id` is defaulted (and RLS-enforced) server-side, so
 * it is never sent from the client.
 */
export async function submitContentReport(input: SubmitReportInput): Promise<void> {
  const error = reportDraftError(input.reason, input.details);
  if (error) throw new Error(error);

  const { error: insertError } = await supabase.from('content_reports').insert({
    target_type: input.targetType,
    target_id: input.targetId,
    reason: input.reason,
    details: normalizeReportDetails(input.details),
  });
  if (insertError) throw insertError;
}

export interface BlockPartnerInput {
  /** null = block without filing a report ('Block only' in the confirm sheet). */
  reason?: ReportReason | null;
  details?: string | null;
}

/**
 * Block the current partner and unpair in one server-side transaction.
 * `null` reason means "block, don't report" — the RPC then skips the report
 * insert and only records the block + unpair.
 */
export async function blockPartnerAndUnpair(input: BlockPartnerInput = {}): Promise<void> {
  const reason = input.reason ?? null;
  if (reason !== null) {
    const error = reportDraftError(reason, input.details);
    if (error) throw new Error(error);
  }

  // Both parameters default to NULL in SQL; the generated Args type models
  // "absent" rather than "null", so an omitted reason is passed as undefined.
  const { error } = await supabase.rpc('block_partner_and_unpair', {
    p_reason: reason ?? undefined,
    p_details: reason === null ? undefined : (normalizeReportDetails(input.details) ?? undefined),
  });
  if (error) throw error;
}

/**
 * Every moderation mutation ends in the same place: the profile row changed
 * (couple_id = null) and every couple-scoped cache segment is stale. Blocking
 * reuses `purgeCoupleScopes` so it behaves exactly like `useUnpair`.
 */
export function applyModerationSideEffects(qc: QueryClient, userId: string | undefined): void {
  qc.invalidateQueries({ queryKey: profileKeys.me(userId) });
  qc.invalidateQueries({ queryKey: moderationKeys.mine(userId) });
  qc.invalidateQueries({ queryKey: moderationKeys.blocks(userId) });
  purgeCoupleScopes(qc);
}

/** Report a place, memory, snap or user. */
export function useSubmitReport(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SubmitReportInput) => submitContentReport(input),
    onSuccess: () => {
      // A report does not change the couple, so only the report list refreshes.
      qc.invalidateQueries({ queryKey: moderationKeys.mine(userId) });
    },
  });
}

/** Block the partner and unpair (optionally reporting them in the same call). */
export function useBlockPartnerAndUnpair(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BlockPartnerInput = {}) => blockPartnerAndUnpair(input),
    onSuccess: () => applyModerationSideEffects(qc, userId),
  });
}
