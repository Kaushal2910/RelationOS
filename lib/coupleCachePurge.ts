import type { QueryClient } from '@tanstack/react-query';

/**
 * Couple-scoped cache purge (PR 1.2).
 *
 * On unpair, every couple-scoped cache segment becomes INVALID for the user:
 * their partner's plans, snaps and matches are gone. Invalidating is not
 * enough by itself (stale data can flash back while refetching), so the
 * couple-scoped entries are REMOVED outright; next mounts refetch fresh,
 * empty solo-scoped data.
 */
const COUPLE_SCOPED_QUERY_PREFIXES: unknown[][] = [
  ['calendar'],
  ['memories'],
  ['wishlist'],
  ['daily_snaps'],
  ['couple'],
  // Partner identity: ['profile','partner',userId,coupleId].
  ['profile', 'partner'],
];

/** Remove every couple-scoped query from the client. */
export function purgeCoupleScopes(queryClient: QueryClient): void {
  for (const prefix of COUPLE_SCOPED_QUERY_PREFIXES) {
    queryClient.removeQueries({ queryKey: prefix });
  }
}
