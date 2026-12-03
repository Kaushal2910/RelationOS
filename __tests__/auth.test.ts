/**
 * Unit tests for lib/auth.ts (pre-launch test runner, 2026-08-09).
 * Supabase client, query client and zustand stores are mocked — we test the
 * wrapper contract (args passed, session branches, sign-out cleanup, error
 * copy mapping), not the Supabase network layer.
 */
import {
  signUpWithEmail,
  signInWithEmail,
  signOut,
  resendVerificationEmail,
  sendPasswordResetEmail,
  authErrorMessage,
  deleteAccount,
} from '../lib/auth';
import { supabase } from '../lib/supabase';
import { queryClient } from '../lib/queryClient';

/**
 * Chainable PostgREST builder mock: `.select().eq()` chains resolve to a
 * configurable { data, error } when awaited (the deleteAccount storage-cleanup
 * path awaits these chains directly).
 */
const makeChain = (result: unknown) => {
  const chain: any = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    maybeSingle: jest.fn(() => Promise.resolve(result)),
    remove: jest.fn(() => Promise.resolve({ data: null, error: null })),
  };
  chain.then = (onFulfilled: any, onRejected?: any) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  return chain;
};

jest.mock('../lib/supabase', () => {
  // Table data is configured per-test via __setTableData.
  const tableData = new Map<string, unknown>();
  const removeSpy = jest.fn(() => Promise.resolve({ data: null, error: null }));
  const from = jest.fn((table: string) => {
    const chain = makeChain(tableData.get(table) ?? { data: [], error: null });
    chain.remove = removeSpy;
    return chain;
  });
  return {
    supabase: {
      auth: {
        signUp: jest.fn(),
        signInWithPassword: jest.fn(),
        signOut: jest.fn(),
        resend: jest.fn(),
        resetPasswordForEmail: jest.fn(),
        getSession: jest.fn(() =>
          Promise.resolve({ data: { session: { user: { id: 'u1' } } }, error: null }),
        ),
      },
      rpc: jest.fn(),
      from,
      storage: {
        from: jest.fn(() => ({
          remove: removeSpy,
        })),
      },
    },
    __setTableData: (table: string, data: unknown) => tableData.set(table, data),
  };
});

jest.mock('../lib/queryClient', () => ({
  queryClient: { clear: jest.fn() },
}));

jest.mock('../stores/discovery', () => {
  const clearMatch = jest.fn();
  return {
    useDiscoveryStore: { getState: () => ({ clearMatch }) },
    __clearMatch: clearMatch,
  };
});

jest.mock('../stores/pairSummary', () => {
  const dismiss = jest.fn();
  return {
    usePairSummaryStore: { getState: () => ({ dismiss }) },
    __dismiss: dismiss,
  };
});

// Push token registration is native-only; its own contract is covered by
// notifications.test.ts. Mocked here so lib/auth can be loaded under jest
// (expo-device / expo-notifications ship ESM that jest does not transform).
jest.mock('../lib/notifications', () => ({
  registerForPushNotificationsAsync: jest.fn(() => Promise.resolve(null)),
  unregisterPushNotificationsAsync: jest.fn(() => Promise.resolve()),
  getNotificationRoute: jest.fn(() => null),
}));

// Test-only handles exposed by the jest.mock() factories above.
const { __clearMatch } = jest.requireMock('../stores/discovery') as { __clearMatch: jest.Mock };
const { __dismiss } = jest.requireMock('../stores/pairSummary') as { __dismiss: jest.Mock };
const { unregisterPushNotificationsAsync } = jest.requireMock('../lib/notifications') as {
  unregisterPushNotificationsAsync: jest.Mock;
};

const auth = supabase.auth as jest.Mocked<typeof supabase.auth>;

const { __setTableData } = jest.requireMock('../lib/supabase') as {
  __setTableData: (table: string, data: unknown) => void;
};

const rpc = supabase.rpc as jest.Mock;
const from = supabase.from as jest.Mock;
const storageFrom = supabase.storage.from as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  // Default: no own files to clean up.
  __setTableData('memories', { data: [], error: null });
  __setTableData('daily_snaps', { data: [], error: null });
  __setTableData('profiles', { data: { avatar_url: null }, error: null });
});

describe('signUpWithEmail', () => {
  it('reports needsEmailVerification when no session is returned (confirm-email ON)', async () => {
    (auth.signUp as jest.Mock).mockResolvedValue({ data: { session: null }, error: null });
    const result = await signUpWithEmail('a@b.com', 'password1', 'Ana');
    expect(result).toEqual({ needsEmailVerification: true });
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'a@b.com',
      password: 'password1',
      options: { data: { display_name: 'Ana' } },
    });
  });

  it('returns needsEmailVerification false when a session exists', async () => {
    (auth.signUp as jest.Mock).mockResolvedValue({
      data: { session: { user: { id: 'u1' } } },
      error: null,
    });
    const result = await signUpWithEmail('a@b.com', 'password1', 'Ana');
    expect(result.needsEmailVerification).toBe(false);
  });

  it('throws when sign-up errors', async () => {
    (auth.signUp as jest.Mock).mockResolvedValue({
      data: {},
      error: { message: 'User already registered' },
    });
    await expect(signUpWithEmail('a@b.com', 'password1', 'Ana')).rejects.toMatchObject({
      message: 'User already registered',
    });
  });
});

describe('signInWithEmail', () => {
  it('passes email + password through', async () => {
    (auth.signInWithPassword as jest.Mock).mockResolvedValue({ data: {}, error: null });
    await signInWithEmail('a@b.com', 'password1');
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'a@b.com',
      password: 'password1',
    });
  });

  it('throws on invalid credentials', async () => {
    (auth.signInWithPassword as jest.Mock).mockResolvedValue({
      data: {},
      error: { message: 'Invalid login credentials' },
    });
    await expect(signInWithEmail('a@b.com', 'wrong')).rejects.toMatchObject({
      message: 'Invalid login credentials',
    });
  });
});

describe('signOut', () => {
  it('clears the query cache and transient stores on success', async () => {
    (auth.signOut as jest.Mock).mockResolvedValue({ error: null });
    await signOut();
    expect(queryClient.clear).toHaveBeenCalledTimes(1);
    expect(__clearMatch).toHaveBeenCalledTimes(1);
    expect(__dismiss).toHaveBeenCalledTimes(1);
  });

  it('detaches the push token BEFORE signing out (the RPC needs the session)', async () => {
    (auth.signOut as jest.Mock).mockResolvedValue({ error: null });
    await signOut();

    expect(unregisterPushNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(unregisterPushNotificationsAsync.mock.invocationCallOrder[0]).toBeLessThan(
      (auth.signOut as jest.Mock).mock.invocationCallOrder[0],
    );
  });

  it('still clears local state when the network call fails', async () => {
    (auth.signOut as jest.Mock).mockResolvedValue({ error: { message: 'network down' } });
    await expect(signOut()).rejects.toMatchObject({ message: 'network down' });
    expect(queryClient.clear).toHaveBeenCalledTimes(1);
  });
});

describe('deleteAccount', () => {
  it('cleans up own storage files, calls delete_account RPC, then signs out + clears caches', async () => {
    __setTableData('memories', {
      data: [{ media: [{ url: 'u1/mem1.jpg' }] }],
      error: null,
    });
    __setTableData('daily_snaps', { data: [{ media_path: 'u1/snap1.jpg' }], error: null });
    __setTableData('profiles', {
      data: { avatar_url: 'https://x.supabase.co/storage/v1/object/public/avatars/u1/old.jpg' },
      error: null,
    });
    rpc.mockResolvedValue({ data: null, error: null });
    (auth.signOut as jest.Mock).mockResolvedValue({ error: null });

    await deleteAccount();

    // The RPC is the authoritative delete.
    expect(rpc).toHaveBeenCalledWith('delete_account');
    // Storage files (memory media, snap, avatar) removed best-effort.
    const removedBuckets = (storageFrom as jest.Mock).mock.calls.map((c) => c[0]);
    expect(removedBuckets).toContain('memory-media');
    expect(removedBuckets).toContain('daily-snaps');
    expect(removedBuckets).toContain('avatars');
    // Local session + caches dropped.
    expect(auth.signOut).toHaveBeenCalled();
    expect(queryClient.clear).toHaveBeenCalledTimes(1);
  });

  it('throws when the delete_account RPC fails and does NOT sign out', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'not_authenticated' } });
    await expect(deleteAccount()).rejects.toMatchObject({ message: 'not_authenticated' });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('proceeds to delete even when storage cleanup fails (best-effort)', async () => {
    // memories fetch rejects → cleanup is swallowed → RPC still runs.
    __setTableData('memories', { data: null, error: { message: 'network down' } });
    rpc.mockResolvedValue({ data: null, error: null });
    (auth.signOut as jest.Mock).mockResolvedValue({ error: null });

    await expect(deleteAccount()).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith('delete_account');
    expect(from).toHaveBeenCalled();
  });
});

describe('resend / reset helpers', () => {
  it('resends the verification email', async () => {
    (auth.resend as jest.Mock).mockResolvedValue({ error: null });
    await resendVerificationEmail('a@b.com');
    expect(auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'a@b.com' });
  });

  it('sends a password reset with an optional redirect', async () => {
    (auth.resetPasswordForEmail as jest.Mock).mockResolvedValue({ error: null });
    await sendPasswordResetEmail('a@b.com', 'relationos://reset-password');
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('a@b.com', {
      redirectTo: 'relationos://reset-password',
    });
  });
});

describe('authErrorMessage', () => {
  it.each([
    ['Invalid login credentials', 'Wrong email or password.'],
    ['Email not confirmed', 'Please verify your email first.'],
    ['User already registered', 'That email is already registered.'],
    ['Rate limit exceeded', 'Too many attempts. Try again in a bit.'],
    ['Too many requests', 'Too many attempts. Try again in a bit.'],
    ['Network request failed', 'Network issue. Check your connection.'],
    ['Something else', 'Something else'],
  ])('maps %s → %s', (input, expected) => {
    expect(authErrorMessage(new Error(input))).toBe(expected);
  });

  it('falls back to a generic message for empty errors', () => {
    expect(authErrorMessage('')).toBe('Something went wrong. Try again.');
  });
});
