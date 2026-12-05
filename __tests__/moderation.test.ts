/**
 * Unit tests for lib/queries/useModeration.ts and the pieces around it
 * (migration 0027, PR 3.2).
 *
 * These pin the parts App Review cares about: the exact insert payload for a
 * report, the `block_partner_and_unpair` RPC contract (including "block without
 * reporting"), the local draft validation, the couple-cache purge after a
 * block, the `blocked` redeem copy, and the legal URLs the app opens.
 *
 * The supabase client is mocked with the same chainable thenable builder used
 * by pairing.test.ts; react-query is driven through a real QueryClient so
 * invalidation is observable.
 */
import { QueryClient } from '@tanstack/react-query';

import {
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  REPORT_REASON_LABELS,
  applyModerationSideEffects,
  blockPartnerAndUnpair,
  normalizeReportDetails,
  reportDraftError,
  submitContentReport,
} from '../lib/queries/useModeration';
import { REDEEM_ERROR_COPY } from '../lib/pairing';
import { DELETE_ACCOUNT_URL, GUIDELINES_URL, PRIVACY_URL, TERMS_URL } from '../lib/legal';

jest.mock('../lib/supabase', () => {
  let queue: unknown[] = [];
  const consume = () => (queue.length > 0 ? queue.shift() : { data: null, error: null });

  const insert = jest.fn();
  const from = jest.fn();
  const rpc = jest.fn();

  const builder: any = {
    insert,
    then: (resolve: (v: unknown) => void) => resolve(consume()),
  };
  insert.mockImplementation(() => builder);
  from.mockImplementation(() => builder);

  return {
    supabase: { from, rpc },
    __from: from,
    __insert: insert,
    __rpc: rpc,
    __setQueue: (q: unknown[]) => {
      queue = q;
    },
  };
});

jest.mock('../lib/coupleCachePurge', () => ({
  purgeCoupleScopes: jest.fn(),
}));

const { __from, __insert, __rpc, __setQueue } = jest.requireMock('../lib/supabase') as {
  __from: jest.Mock;
  __insert: jest.Mock;
  __rpc: jest.Mock;
  __setQueue: (q: unknown[]) => void;
};
const { purgeCoupleScopes } = jest.requireMock('../lib/coupleCachePurge') as {
  purgeCoupleScopes: jest.Mock;
};

beforeEach(() => {
  jest.clearAllMocks();
  __setQueue([]);
});

describe('report reason surface', () => {
  it('offers exactly the reasons the CHECK constraint accepts', () => {
    expect(REPORT_REASONS).toEqual([
      'inappropriate',
      'harassment',
      'spam',
      'inaccurate',
      'privacy',
      'other',
    ]);
  });

  it('has a non-empty label for every reason', () => {
    for (const reason of REPORT_REASONS) {
      expect(REPORT_REASON_LABELS[reason].length).toBeGreaterThan(0);
    }
  });
});

describe('normalizeReportDetails', () => {
  it('trims and treats blank as absent', () => {
    expect(normalizeReportDetails('  loud music  ')).toBe('loud music');
    expect(normalizeReportDetails('   ')).toBeNull();
    expect(normalizeReportDetails('')).toBeNull();
    expect(normalizeReportDetails(null)).toBeNull();
    expect(normalizeReportDetails(undefined)).toBeNull();
  });
});

describe('reportDraftError', () => {
  it('requires a reason', () => {
    expect(reportDraftError(null, '')).toMatch(/reason/i);
  });

  it('accepts a reason with no details', () => {
    expect(reportDraftError('spam', '')).toBeNull();
  });

  it(`rejects details over ${REPORT_DETAILS_MAX} characters`, () => {
    expect(reportDraftError('spam', 'x'.repeat(REPORT_DETAILS_MAX))).toBeNull();
    expect(reportDraftError('spam', 'x'.repeat(REPORT_DETAILS_MAX + 1))).toMatch(/under/i);
  });
});

describe('submitContentReport', () => {
  it('inserts the target, reason and trimmed details (never reporter_id)', async () => {
    __setQueue([{ data: null, error: null }]);

    await submitContentReport({
      targetType: 'place',
      targetId: 'place-1',
      reason: 'inaccurate',
      details: '  permanently closed  ',
    });

    expect(__from).toHaveBeenCalledWith('content_reports');
    expect(__insert).toHaveBeenCalledWith({
      target_type: 'place',
      target_id: 'place-1',
      reason: 'inaccurate',
      details: 'permanently closed',
    });
    // RLS defaults reporter_id to auth.uid(): sending it from the client would
    // let a caller claim someone else's report.
    expect(__insert.mock.calls[0][0]).not.toHaveProperty('reporter_id');
  });

  it('sends null (not an empty string) when details are blank', async () => {
    __setQueue([{ data: null, error: null }]);

    await submitContentReport({
      targetType: 'memory',
      targetId: 'memory-9',
      reason: 'other',
      details: '   ',
    });

    expect(__insert.mock.calls[0][0].details).toBeNull();
  });

  it('fails locally, without a round trip, when no reason is given', async () => {
    await expect(
      submitContentReport({ targetType: 'user', targetId: 'u1', reason: null as never }),
    ).rejects.toThrow(/reason/i);
    expect(__insert).not.toHaveBeenCalled();
  });

  it('surfaces the PostgREST error', async () => {
    __setQueue([{ data: null, error: { message: 'new row violates row-level security' } }]);

    await expect(
      submitContentReport({ targetType: 'place', targetId: 'p', reason: 'spam' }),
    ).rejects.toMatchObject({ message: expect.stringContaining('row-level security') });
  });
});

describe('blockPartnerAndUnpair (RPC contract, 0027)', () => {
  it('reports and blocks in one call', async () => {
    __rpc.mockResolvedValue({ data: { couple_id: 'c1' }, error: null });

    await blockPartnerAndUnpair({ reason: 'harassment', details: ' constant pings ' });

    expect(__rpc).toHaveBeenCalledWith('block_partner_and_unpair', {
      p_reason: 'harassment',
      p_details: 'constant pings',
    });
  });

  it('blocks only, leaving both parameters absent, when no reason is given', async () => {
    __rpc.mockResolvedValue({ data: null, error: null });

    await blockPartnerAndUnpair();
    await blockPartnerAndUnpair({ reason: null });

    for (const call of __rpc.mock.calls) {
      expect(call[0]).toBe('block_partner_and_unpair');
      expect(call[1].p_reason).toBeUndefined();
      expect(call[1].p_details).toBeUndefined();
    }
  });

  it('drops blank details even with a reason', async () => {
    __rpc.mockResolvedValue({ data: null, error: null });

    await blockPartnerAndUnpair({ reason: 'spam', details: '  ' });

    expect(__rpc.mock.calls[0][1]).toEqual({ p_reason: 'spam', p_details: undefined });
  });

  it('validates the reason before calling the RPC', async () => {
    await expect(blockPartnerAndUnpair({ reason: 'bogus' as never })).rejects.toThrow(/listed/i);
    expect(__rpc).not.toHaveBeenCalled();
  });

  it('surfaces the RPC error', async () => {
    __rpc.mockResolvedValue({ data: null, error: { message: 'not paired' } });

    await expect(blockPartnerAndUnpair()).rejects.toMatchObject({ message: 'not paired' });
  });
});

describe('applyModerationSideEffects', () => {
  const userId = 'user-1';

  function clientWithCoupleData() {
    // gcTime: Infinity — a scheduled gc timer would otherwise keep jest alive.
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    qc.setQueryData(['profile', userId], { id: userId });
    qc.setQueryData(['plans', userId, 'couple-1', 'list'], []);
    qc.setQueryData(['memories', userId, 'couple-1', 'list'], []);
    return qc;
  }

  it('purges every couple-scoped segment', () => {
    const qc = clientWithCoupleData();

    applyModerationSideEffects(qc, userId);

    expect(purgeCoupleScopes).toHaveBeenCalledWith(qc);
  });

  it('invalidates the profile, report list and block list', () => {
    const qc = clientWithCoupleData();
    const invalidate = jest.spyOn(qc, 'invalidateQueries');

    applyModerationSideEffects(qc, userId);

    const keys = invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(['profile', userId]));
    expect(keys).toContain(JSON.stringify(['content_reports', userId]));
    expect(keys).toContain(JSON.stringify(['user_blocks', userId]));
  });
});

describe('REDEEM_ERROR_COPY.blocked (0027)', () => {
  it('explains that a block vetoes re-pairing', () => {
    expect(REDEEM_ERROR_COPY.blocked).toMatch(/blocked/i);
    expect(REDEEM_ERROR_COPY.blocked).toMatch(/unblock/i);
  });
});

describe('legal URLs', () => {
  it('points at the published documents the store forms request', () => {
    expect(PRIVACY_URL).toBe('https://relationos.app/legal/privacy-policy');
    expect(TERMS_URL).toBe('https://relationos.app/legal/terms-of-service');
    expect(GUIDELINES_URL).toBe('https://relationos.app/legal/community-guidelines');
    expect(DELETE_ACCOUNT_URL).toBe('https://relationos.app/legal/delete-account');
  });
});
