import type { Place } from '../types/place';

/**
 * Deck queue helpers (PR 1.2).
 *
 * `get_deck_for_user` excludes already-swiped places server-side, which makes
 * any offset-based pagination inherently racy: swiping N places between two
 * fetches shifts the window and can skip cards. The queue therefore always
 * refetches with `p_offset = 0` and deduplicates the new batch against the
 * already-queued place ids in memory.
 */

/**
 * Merge a freshly fetched batch into the queued deck.
 * Skips: duplicates seen anywhere in the deck, and places already recorded as
 * swiped (they can still appear server-side for the partner-mirror or while
 * the server-side exclusion view catches up).
 */
export function appendDeckBatch(
  current: Place[],
  batch: Place[],
  swipedIds: ReadonlySet<string>,
): Place[] {
  const seen = new Set<string>(swipedIds);
  for (const p of current) seen.add(p.id);

  const fresh: Place[] = [];
  for (const place of batch) {
    if (!place?.id || seen.has(place.id)) continue;
    seen.add(place.id);
    fresh.push(place);
  }
  return [...current, ...fresh];
}

/**
 * The number of un-swiped cards near the end of the queue that triggers a
 * background prefetch (`PREFETCH_THRESHOLD` cards still visible while the
 * next batch loads).
 */
export const PREFETCH_THRESHOLD = 2;

/** First page size for the deck RPC. */
export const DECK_PAGE_SIZE = 20;
