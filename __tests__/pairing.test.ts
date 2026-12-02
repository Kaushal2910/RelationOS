/**
 * Unit tests for lib/pairing.ts (pre-launch test runner, 2026-08-09; updated
 * for the 0023/0024 RPC-backed invite flow in PR 1.2).
 * Supabase client is mocked with a chainable thenable query builder driven by
 * a per-test result queue. We verify the `create_invite_code` contract, the
 * `{ ok, error }` result mapping of `redeem_invite_code` (rate_limited,
 * expired, invalid, already_paired, self_code, already_used), skip, and
 * error copy mapping (incl. the server-side rate_limited from migration 0019).
 */
import {
  generateInviteCode,
  redeemInviteCode,
  skipPairing,
  pairingErrorMessage,
  REDEEM_ERROR_COPY,
} from '../lib/pairing';

jest.mock('../lib/supabase', () => {
  // Query builder: every method returns the builder itself, and the builder is
  // a thenable that resolves the NEXT queued result — mimics supabase-js chains
  // like .update(x).eq(...).eq(...).select() and direct awaits like update(x).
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
    __rpc: rpc,
    __setQueue: (q: unknown[]) => {
      queue = q;
    },
  };
});

// Test-only handles exposed by the jest.mock() factory above.
const { __from, __update, __rpc, __setQueue } = jest.requireMock('../lib/supabase') as {
  __from: jest.Mock;
  __update: jest.Mock;
  __rpc: jest.Mock;
  __setQueue: (q: unknown[]) => void;
};

beforeEach(() => {
  jest.clearAllMocks();
  __setQueue([]);
});

describe('generateInviteCode (RPC contract, migration 0023)', () => {
  it('calls create_invite_code with no args and returns the RPC row', async () => {
    __rpc.mockResolvedValue({
      data: [{ code: 'QPW47X', couple_id: 'couple-1', expires_at: '2026-02-21T00:00:00Z' }],
      error: null,
    });

    const result = await generateInviteCode('user-1');

    expect(result.code).toBe('QPW47X');
    expect(result.coupleId).toBe('couple-1');
    expect(__rpc).toHaveBeenCalledWith('create_invite_code');
    // No direct couples/invite_codes writes from the client anymore.
    expect(__from).not.toHaveBeenCalled();
  });

  it('throws when the RPC returns no row', async () => {
    __rpc.mockResolvedValue({ data: [], error: null });
    await expect(generateInviteCode('user-1')).rejects.toMatchObject({
      message: /Could not generate a code/,
    });
  });

  it('propagates RPC errors', async () => {
    __rpc.mockResolvedValue({ data: null, error: { message: 'rate limited' } });
    await expect(generateInviteCode('user-1')).rejects.toMatchObject({ message: 'rate limited' });
  });
});

describe('redeemInviteCode ({ ok, error } mapping, migration 0024)', () => {
  it('normalizes (trims + uppercases) the code before calling the RPC', async () => {
    __rpc.mockResolvedValue({ data: { ok: true, couple_id: 'couple-1' }, error: null });
    const coupleId = await redeemInviteCode(' abc123 ');
    expect(coupleId).toBe('couple-1');
    expect(__rpc).toHaveBeenCalledWith('redeem_invite_code', { p_code: 'ABC123' });
  });

  it('throws when redemption transport fails', async () => {
    __rpc.mockResolvedValue({ data: null, error: { message: 'expired' } });
    await expect(redeemInviteCode('ABC123')).rejects.toMatchObject({ message: 'expired' });
  });

  it.each([
    ['rate_limited'],
    ['expired'],
    ['invalid'],
    ['already_paired'],
    ['self_code'],
    ['already_used'],
  ])('surfaces structured %s failure as user-facing copy', async (errCode) => {
    __rpc.mockResolvedValue({ data: { ok: false, error: errCode }, error: null });
    await expect(redeemInviteCode('ABC123')).rejects.toMatchObject({
      message: REDEEM_ERROR_COPY[errCode as keyof typeof REDEEM_ERROR_COPY],
    });
  });

  it('passes through unknown structured error strings', async () => {
    __rpc.mockResolvedValue({ data: { ok: false, error: 'weird_case' }, error: null });
    await expect(redeemInviteCode('ABC123')).rejects.toMatchObject({ message: 'weird_case' });
  });

  it('defaults to invalid when the result carries no error field', async () => {
    __rpc.mockResolvedValue({ data: { ok: false }, error: null });
    await expect(redeemInviteCode('ABC123')).rejects.toMatchObject({
      message: REDEEM_ERROR_COPY.invalid,
    });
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

  it('passes already-user-facing copy through unchanged (structured errors)', () => {
    expect(pairingErrorMessage(new Error(REDEEM_ERROR_COPY.invalid))).toBe(
      REDEEM_ERROR_COPY.invalid,
    );
  });
});
