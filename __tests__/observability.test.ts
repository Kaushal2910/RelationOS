/**
 * Observability hardening tests (PR 2.2).
 *
 * Two contracts are pinned here:
 *   1. lib/globalErrorHandlers — install ONCE at module scope, CHAIN the
 *      previous ErrorUtils handler, forward uncaught errors and unhandled
 *      rejections, and never recurse when the reporter itself throws.
 *   2. lib/logger — info/debug are development-only; warn/error (and remote
 *      reporting) survive a release build.
 *
 * `__DEV__` is a Metro global that jest-expo defines as `true`; these tests flip
 * it to prove the release behaviour and restore it after each case.
 */
import { logger } from '../lib/logger';
import { reportRemoteError } from '../lib/errorReporting';
import {
  areGlobalErrorHandlersInstalled,
  installGlobalErrorHandlers,
  resetGlobalErrorHandlers,
} from '../lib/globalErrorHandlers';

jest.mock('../lib/errorReporting', () => ({ reportRemoteError: jest.fn() }));

const mockReport = reportRemoteError as jest.Mock;

/* ─────────────────────────── global handler harness ─────────────────────────── */

type Handler = (error: Error, isFatal?: boolean) => void;

interface FakeErrorUtils {
  getGlobalHandler: jest.Mock;
  setGlobalHandler: jest.Mock;
  current: Handler | null;
}

function installFakeErrorUtils(previous?: Handler): FakeErrorUtils {
  const fake: FakeErrorUtils = {
    current: previous ?? null,
    getGlobalHandler: jest.fn(() => fake.current ?? undefined),
    setGlobalHandler: jest.fn((handler: Handler) => {
      fake.current = handler;
    }),
  };
  (globalThis as { ErrorUtils?: unknown }).ErrorUtils = fake;
  return fake;
}

/** The handler our module most recently registered. */
function installedHandler(): Handler {
  return (globalThis as unknown as { ErrorUtils: FakeErrorUtils }).ErrorUtils.current as Handler;
}

const listeners = new Map<string, (event: unknown) => void>();

function installFakeEventTarget(): void {
  (globalThis as { addEventListener?: unknown }).addEventListener = jest.fn(
    (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
  );
  (globalThis as { removeEventListener?: unknown }).removeEventListener = jest.fn(
    (type: string) => {
      listeners.delete(type);
    },
  );
}

beforeEach(() => {
  mockReport.mockClear();
  listeners.clear();
  resetGlobalErrorHandlers();
  delete (globalThis as { ErrorUtils?: unknown }).ErrorUtils;
  delete (globalThis as { addEventListener?: unknown }).addEventListener;
  delete (globalThis as { removeEventListener?: unknown }).removeEventListener;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  resetGlobalErrorHandlers();
  delete (globalThis as { ErrorUtils?: unknown }).ErrorUtils;
  delete (globalThis as { addEventListener?: unknown }).addEventListener;
  delete (globalThis as { removeEventListener?: unknown }).removeEventListener;
  jest.restoreAllMocks();
  (globalThis as { __DEV__?: boolean }).__DEV__ = true;
});

describe('installGlobalErrorHandlers', () => {
  it('is idempotent — a second call does not chain itself again', () => {
    installFakeErrorUtils();
    expect(installGlobalErrorHandlers()).toBe(true);
    expect(installGlobalErrorHandlers()).toBe(false);

    const utils = (globalThis as unknown as { ErrorUtils: FakeErrorUtils }).ErrorUtils;
    expect(utils.setGlobalHandler).toHaveBeenCalledTimes(1);
    expect(areGlobalErrorHandlersInstalled()).toBe(true);
  });

  it('reports an uncaught error and still calls the previous handler', () => {
    const previous = jest.fn();
    installFakeErrorUtils(previous);
    installGlobalErrorHandlers();

    const error = new Error('native module exploded');
    installedHandler()(error, true);

    expect(previous).toHaveBeenCalledWith(error, true);
    expect(mockReport).toHaveBeenCalledTimes(1);
    expect(mockReport.mock.calls[0][0].msg).toMatch(/Uncaught error/);
    expect(mockReport.mock.calls[0][0].data).toEqual({ isFatal: true });
  });

  it('works with no previous handler (fresh RN, web shim)', () => {
    installFakeErrorUtils();
    installGlobalErrorHandlers();

    expect(() => installedHandler()(new Error('boom'), false)).not.toThrow();
    expect(mockReport).toHaveBeenCalledTimes(1);
  });

  it('forwards unhandled rejections', () => {
    installFakeErrorUtils();
    installFakeEventTarget();
    installGlobalErrorHandlers();

    const listener = listeners.get('unhandledrejection');
    expect(typeof listener).toBe('function');
    listener?.({ reason: new Error('unawaited') });

    expect(mockReport).toHaveBeenCalledTimes(1);
    expect(mockReport.mock.calls[0][0].msg).toMatch(/Unhandled promise rejection/);
    expect(mockReport.mock.calls[0][0].error.message).toBe('unawaited');
  });

  it('stringifies a non-Error rejection reason', () => {
    installFakeErrorUtils();
    installFakeEventTarget();
    installGlobalErrorHandlers();

    listeners.get('unhandledrejection')?.({ reason: 'just a string' });

    expect(mockReport.mock.calls[0][0].error).toBe('just a string');
  });

  it('does not recurse when the reporter throws, and still chains', () => {
    const previous = jest.fn();
    installFakeErrorUtils(previous);
    installGlobalErrorHandlers();

    // A failing sink re-enters through the very same handler before throwing.
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {
      installedHandler()(new Error('nested'), false);
      throw new Error('sink is down');
    });

    expect(() => installedHandler()(new Error('top'), false)).not.toThrow();

    // The re-entrant call is DROPPED (that is the guard), so the sink ran once
    // rather than twice. Chaining is never suppressed, so RN's handler saw both
    // errors — swallowing a chain would lose the crash/RedBox behaviour.
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(previous).toHaveBeenCalledTimes(2);

    // The guard is not sticky: the next unrelated error reports normally.
    errorSpy.mockImplementation(() => {});
    installedHandler()(new Error('later'), false);
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it('survives a throwing logger without losing the previous handler', () => {
    const previous = jest.fn();
    installFakeErrorUtils(previous);
    installGlobalErrorHandlers();
    jest.spyOn(logger, 'error').mockImplementationOnce(() => {
      throw new Error('sink is down');
    });

    const error = new Error('top');
    expect(() => installedHandler()(error, true)).not.toThrow();
    expect(previous).toHaveBeenCalledWith(error, true);
  });

  it('degrades to a no-op on a runtime without ErrorUtils or addEventListener', () => {
    expect(() => installGlobalErrorHandlers()).not.toThrow();
    expect(areGlobalErrorHandlersInstalled()).toBe(true);
  });

  it('reset restores the previous handler and detaches the listener', () => {
    const previous = jest.fn();
    installFakeErrorUtils(previous);
    installFakeEventTarget();
    installGlobalErrorHandlers();

    resetGlobalErrorHandlers();

    const utils = (globalThis as unknown as { ErrorUtils: FakeErrorUtils }).ErrorUtils;
    expect(utils.current).toBe(previous);
    expect(listeners.has('unhandledrejection')).toBe(false);
    expect(areGlobalErrorHandlersInstalled()).toBe(false);
  });
});

describe('logger production gating', () => {
  it('keeps info/debug in development', () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = true;

    logger.info('dev info');
    logger.debug('dev debug');

    expect(console.log).toHaveBeenCalledTimes(2);
  });

  it('drops info/debug from a release build', () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;

    logger.info('release info');
    logger.debug('release debug');

    expect(console.log).not.toHaveBeenCalled();
  });

  it('still emits warn/error and still reports remotely in a release build', () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;

    logger.warn('release warn');
    logger.error('release error', new Error('boom'));

    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(mockReport).toHaveBeenCalledTimes(1);
    expect(mockReport.mock.calls[0][0].level).toBe('error');
  });

  it('logs everything when __DEV__ is undefined (Node / scripts)', () => {
    delete (globalThis as { __DEV__?: boolean }).__DEV__;

    logger.info('node info');
    logger.debug('node debug');

    expect(console.log).toHaveBeenCalledTimes(2);
  });
});
