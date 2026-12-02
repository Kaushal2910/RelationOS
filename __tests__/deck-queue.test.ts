/**
 * Unit tests for lib/deckQueue.ts (PR 1.2): offset-shift-proof deck batching.
 * get_deck_for_user excludes swiped places server-side, so every prefetch
 * happens with p_offset = 0 and the batch is deduplicated against queued +
 * already-swiped ids in memory.
 */
import { appendDeckBatch, PREFETCH_THRESHOLD, DECK_PAGE_SIZE } from '../lib/deckQueue';
import type { Place } from '../types/place';

function place(id: string): Place {
  return {
    id,
    name: `Place ${id}`,
    category: 'restaurant',
    city: 'Pune',
    source: 'manual',
    tags: [],
    address: null,
    area: null,
    avg_cost_inr: null,
    booking_url: null,
    cover_url: null,
    created_at: null,
    description: null,
    external_ref: null,
    is_active: true,
    lat: null,
    lng: null,
    moods: [],
    price_level: null,
    rating: null,
    timings: null,
    updated_at: null,
  } as unknown as Place;
}

describe('appendDeckBatch', () => {
  it('appends only ids not already queued or swiped', () => {
    const current = [place('a'), place('b')];
    const batch = [place('b'), place('c'), place('d')];
    const next = appendDeckBatch(current, batch, new Set());
    expect(next.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('skips places the user already swiped this session', () => {
    const next = appendDeckBatch([], [place('swiped'), place('fresh')], new Set(['swiped']));
    expect(next.map((p) => p.id)).toEqual(['fresh']);
  });

  it('tolerates malformed rows (missing id) and empty batches', () => {
    expect(appendDeckBatch([], [], new Set())).toEqual([]);
    const next = appendDeckBatch(
      [place('a')],
      [undefined as unknown as Place, place('a')],
      new Set(),
    );
    expect(next).toHaveLength(1);
  });

  it('deduplicates inside a single batch itself', () => {
    const next = appendDeckBatch([], [place('x'), place('x')], new Set());
    expect(next.map((p) => p.id)).toEqual(['x']);
  });
});

describe('deck pagination constants', () => {
  it('prefetch keeps a visible buffer and a bounded page size', () => {
    expect(PREFETCH_THRESHOLD).toBeGreaterThanOrEqual(1);
    expect(DECK_PAGE_SIZE).toBeGreaterThan(PREFETCH_THRESHOLD);
  });
});
