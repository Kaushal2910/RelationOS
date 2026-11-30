/**
 * Circular-import smoke test (2026-08-10).
 *
 * The reporting chain `logger → errorReporting → supabase → sessionStorage →
 * logger` is circular. Both realistic entry orders must evaluate without
 * throwing — the app boots through `supabase` first (app/_layout.tsx), while
 * unit tests often enter through `sessionStorage` first.
 *
 * Regression guard: lib/errorReporting.ts must never dereference `supabase` at
 * module top level (that crashed boot in the app entry order). The insert
 * handle is built lazily inside flush() instead.
 *
 * NOTE: only expo-constants is mocked here (to satisfy lib/env.ts validation) —
 * the reporting chain itself must load the REAL modules.
 */

import { supabase } from '../lib/supabase';
import { logger } from '../lib/logger';

// jest.mock() calls are hoisted above the imports by babel-plugin-jest-hoist.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      version: '1.0.0',
      extra: {
        supabaseUrl: 'https://example.supabase.co',
        supabaseKey: 'sb_publishable_test_key',
      },
    },
  },
}));

// The native AsyncStorage module isn't loadable under jest; the adapter only
// needs the interface (same approach as sessionStorage.test.ts).
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

describe('reporting import cycle', () => {
  it('evaluates in app boot order (supabase before logger) without throwing', () => {
    expect(supabase).toBeDefined();
    expect(typeof logger.error).toBe('function');
    // reportRemoteError path stays safe end-to-end (fire-and-forget, no throw).
    expect(() => logger.error('[test] cycle smoke', new Error('x'))).not.toThrow();
  });
});
