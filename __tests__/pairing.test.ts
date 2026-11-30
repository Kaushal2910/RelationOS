/**
 * Unit tests for lib/pairing.ts (pre-launch test runner, 2026-08-09).
 * Supabase client is mocked with a chainable thenable query builder driven by
 * a per-test result queue. We verify the code-generation contract (length +
 * alphabet), the retry-on-duplicate path, redemption normalization, skip, and
 * error copy mapping (incl. the server-side rate_limited from migration 0019).
 */
import {
  generateInviteCode,
  redeemInviteCode,
  skipPairing,
  pairingErrorMessage,
} from '../lib/pairing';

jest.mock('../lib/supabase', () => {
  // Query builder: every method returns the builder itself, and the builder is
  // a thenable that resolves the NEXT queued result — mimics supabase-js chains
  // like .insert(x).select('id').single() and direct awaits like insert(x).
  let queue: unknown[] = [];
  const consume = () => (queue.length > 0 ? queue.shift() : { data: null, error: null });

  const insert = jest.fn();
  const update = jest.fn();
  const eq = jest.fn();
  const select = jest.fn();
  const single = jest.fn();
  const from = jest.fn();

  const builder: any = {
    insert,
    update,
    eq,
    select,
    single,
    then: (resolve: (v: unknown) => void) => resolve(consume()),
  };
  insert.mockImplementation(() => builder);
  update.mockImplementation(() => builder);
  eq.mockImplementation(() => builder);
  select.mockImplementation(() => builder);
  single.mockImplementation(() => builder);
  from.mockImplementation(() => builder);

  const rpc = jest.fn();

  return {
    supabase: { from, rpc },
    __from: from,
    __insert: insert,
    __update: update,
    __eq: eq,
    __rpc: rpc,
    __setQueue: (q: unknown[]) => {
      queue = q;
    },
  };
});

// Test-only handles exposed by the jest.mock() factory above.
const { __from, __insert, __update, __rpc, __setQueue } = jest.requireMock('../lib/supabase') as {
  __from: jest.Mock;
  __insert: jest.Mock;
  __update: jest.Mock;
  __rpc: jest.Mock;
  __setQueue: (q: unknown[]) => void;
};

// Alphabet used by lib/pairing.ts — no 0/O/1/I so codes are mistype-proof.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

beforeEach(() => {
  jest.clearAllMocks();
  __setQueue([]);
});

describe('generateInviteCode', () => {
  it('creates a couple then mints a 6-char code from the safe alphabet', async () => {
    __setQueue([
      { data: { id: 'couple-1' }, error: null }, // couples insert chain
      { data: {}, error: null }, // invite_codes insert
    ]);

    const result = await generateInviteCode('user-1');

    expect(result.coupleId).toBe('couple-1');
    expect(result.code).toHaveLength(6);
    for (const ch of result.code) expect(ALPHABET).toContain(ch);
    // couples insert: user_a_id = caller; invite insert: owned by caller
    expect(__from).toHaveBeenNthCalledWith(1, 'couples');
    expect(__from).toHaveBeenNthCalledWith(2, 'invite_codes');
    expect(__insert).toHaveBeenNthCalledWith(1, { user_a_id: 'user-1' });
    expect(__insert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ couple_id: 'couple-1', created_by: 'user-1' }),
    );
  });

  it('retries once on a code collision then succeeds', async () => {
    __setQueue([
      { data: { id: 'couple-1' }, error: null },
      {
        data: null,
        error: { message: 'duplicate key value violates unique constraint "invite_codes_pkey"' },
      },
      { data: {}, error: null },
    ]);

    const result = await generateInviteCode('user-1');
    expect(result.code).toHaveLength(6);
    // couples insert + 2 invite attempts
    expect(__insert).toHaveBeenCalledTimes(3);
  });

  it('fails after a non-duplicate insert error', async () => {
    __setQueue([
      { data: { id: 'couple-1' }, error: null },
      { data: null, error: { message: 'permission denied for table invite_codes' } },
    ]);
    await expect(generateInviteCode('user-1')).rejects.toMatchObject({
      message: /permission denied/,
    });
  });
});

describe('redeemInviteCode', () => {
  it('normalizes (trims + uppercases) the code before calling the RPC', async () => {
    __rpc.mockResolvedValue({ data: { ok: true, couple_id: 'couple-1' }, error: null });
    const coupleId = await redeemInviteCode('  abc123 ');
    expect(coupleId).toBe('couple-1');
    expect(__rpc).toHaveBeenCalledWith('redeem_invite_code', { p_code: 'ABC123' });
  });

  it('throws when redemption fails', async () => {
    __rpc.mockResolvedValue({ data: null, error: { message: 'expired' } });
    await expect(redeemInviteCode('ABC123')).rejects.toMatchObject({ message: 'expired' });
  });

  it('surfaces a structured failure result as an error', async () => {
    __rpc.mockResolvedValue({ data: { ok: false, error: 'rate_limited' }, error: null });
    await expect(redeemInviteCode('ABC123')).rejects.toMatchObject({ message: 'rate_limited' });
  });
});

describe('skipPairing', () => {
  it('stamps pairing_skipped_at on the caller profile', async () => {
    __setQueue([{ error: null }]);
    await skipPairing('user-1');
    expect(__from).toHaveBeenCalledWith('profiles');
    expect(__update).toHaveBeenCalledWith(
      expect.objectContaining({ pairing_skipped_at: expect.any(String) }),
    );
  });
});

describe('pairingErrorMessage', () => {
  it.each([
    ['self_code', "That's your own code — share it with your partner instead."],
    ['already_used', 'That code has already been used.'],
    ['already_paired', "You're already paired with someone."],
    ['expired', 'That code has expired. Ask your partner for a new one.'],
    ['rate_limited', 'Too many attempts. Wait a minute and try again.'],
    ['Too many requests', 'Too many attempts. Wait a minute and try again.'],
    ['invalid', "That code doesn't exist. Check the letters and try again."],
    ['Network request failed', 'Network issue. Check your connection.'],
    ['mystery error', 'Could not pair. Try again.'],
  ])('maps %s → %s', (input, expected) => {
    expect(pairingErrorMessage(new Error(input))).toBe(expected);
  });
});
