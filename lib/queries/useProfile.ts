import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { purgeCoupleScopes } from '../coupleCachePurge';
import type { Profile } from '../../types/profile';
import type { CoupleRow } from '../database.types';

export const profileKeys = {
  me: (userId: string | undefined) => ['profile', userId] as const,
};

async function fetchProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw error;
  return data ?? null;
}

/** The current user's profile row. `enabled` off until we have a user id. */
export function useProfile(userId: string | undefined) {
  return useQuery({
    queryKey: profileKeys.me(userId),
    queryFn: () => fetchProfile(userId as string),
    enabled: !!userId,
  });
}

interface UpdateProfileInput {
  displayName: string;
  city: string;
  avatarUrl?: string;
  /** When true, stamps onboarded_at=now (marks profile setup complete). */
  completeOnboarding?: boolean;
  /** 18+ verified birth date (YYYY-MM-DD) — written together with consent stamps. */
  birthDate?: string;
  /** Consent stamps (age 18+, terms, privacy, guidelines) + accepted version. */
  consent?: {
    ageVerifiedAt: string;
    termsAcceptedAt: string;
    privacyAcceptedAt: string;
    /** 0026 column: when the community guidelines were accepted. */
    contentGuidelinesAcceptedAt: string;
    /** 0026 column: which Terms revision was accepted (lib/legal TERMS_VERSION). */
    termsVersion: string;
  };
}

/** Updates the current user's profile; invalidates the cached profile on success. */
export function useUpdateProfile(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      displayName,
      city,
      avatarUrl,
      completeOnboarding,
      birthDate,
      consent,
    }: UpdateProfileInput) => {
      const updates = {
        display_name: displayName,
        city,
        ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
        ...(completeOnboarding ? { onboarded_at: new Date().toISOString() } : {}),
        ...(birthDate ? { birth_date: birthDate } : {}),
        // 0023's trigger stamps age_verified_at server-side as a backstop;
        // we write it explicitly so the app never relies on trigger ordering.
        ...(consent
          ? {
              age_verified_at: consent.ageVerifiedAt,
              terms_accepted_at: consent.termsAcceptedAt,
              privacy_accepted_at: consent.privacyAcceptedAt,
              content_guidelines_accepted_at: consent.contentGuidelinesAcceptedAt,
              terms_version: consent.termsVersion,
            }
          : {}),
      };
      const { error } = await supabase
        .from('profiles')
        // Generated types (database.types.ts) now satisfy the write generics.
        .update(updates)
        .eq('id', userId as string);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: profileKeys.me(userId) });
    },
  });
}

async function fetchCouple(coupleId: string): Promise<CoupleRow | null> {
  const { data, error } = await supabase
    .from('couples')
    .select('*')
    .eq('id', coupleId)
    .maybeSingle();

  if (error) throw error;
  return data ?? null;
}

/** Fetch couple metadata. */
export function useCouple(coupleId: string | undefined) {
  return useQuery({
    queryKey: ['couple', coupleId],
    queryFn: () => fetchCouple(coupleId as string),
    enabled: !!coupleId,
    staleTime: 60_000,
  });
}

async function fetchPartnerProfile(userId: string, coupleId: string): Promise<Profile | null> {
  const couple = await fetchCouple(coupleId);
  if (!couple) return null;

  const partnerId = couple.user_a_id === userId ? couple.user_b_id : couple.user_a_id;
  if (!partnerId) return null;

  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', partnerId)
    .maybeSingle();

  if (error) throw error;
  return data ?? null;
}

/** Fetch the partner's profile. */
export function usePartnerProfile(userId: string | undefined, coupleId: string | undefined) {
  return useQuery({
    queryKey: ['profile', 'partner', userId, coupleId],
    queryFn: () => fetchPartnerProfile(userId as string, coupleId as string),
    enabled: !!userId && !!coupleId,
    staleTime: 60_000,
  });
}

/**
 * Unpair from the current partner. Must go through the definer unpair_me()
 * RPC (migration 0020): 0012's profiles with-check blocks a direct
 * couple_id=null update (null is distinct from the current couple id), so the
 * old client-side update always failed with an RLS error. The 0011 trigger
 * then nullifies the partner's couple_id and resets the couple row.
 */
export function useUnpair(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('unpair_me');
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: profileKeys.me(userId) });
      qc.invalidateQueries({ queryKey: ['profile', userId] });
      // Unpair invalidates EVERY couple-scoped segment — see lib/coupleCachePurge.
      purgeCoupleScopes(qc);
    },
  });
}
