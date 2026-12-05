import { logger } from './logger';

/**
 * Global error plumbing (PR 2.2) — installed once, at module load.
 *
 * Why not a React effect: `useEffect` only runs after the first commit, so
 * anything that throws during the very first render (or in a native module
 * callback that fires before the tree mounts) is invisible to the app and only
 * reaches RN's default handler. Installing at module evaluation — which happens
 * before `RootLayout` ever renders — closes that window.
 *
 * Three invariants:
 *   1. IDEMPOTENT. Fast Refresh re-evaluates modules; `install()` must not wrap
 *      the previous handler in a chain that grows on every reload.
 *   2. CHAIN, NEVER SWALLOW. The previously installed handler is preserved and
 *      invoked with the same arguments, so RN's dev RedBox and its production
 *      crash behaviour are untouched — we only observe.
 *   3. NO RE-ENTRANCY. Reporting runs inside a try/catch under a re-entrancy
 *      guard: if the reporter itself throws (or synchronously re-enters through
 *      an unhandled rejection), the handler must not recurse forever.
 *
 * Safe on every runtime: `ErrorUtils` is RN-only, `addEventListener` is
 * browser/RN-only. Under Jest/Node both are absent unless a test installs them,
 * and the module degrades to a no-op instead of throwing at import time.
 */

type ErrorUtilsHandler = (error: Error, isFatal?: boolean) => void;

interface ErrorUtilsLike {
  getGlobalHandler?: () => ErrorUtilsHandler | undefined;
  setGlobalHandler?: (handler: ErrorUtilsHandler) => void;
}

/** Rejection-shaped event; RN's polyfill and the web both pass `{ reason }`. */
interface UnhandledRejectionEventLike {
  reason?: unknown;
  promise?: unknown;
}

const UNHANDLED_REJECTION = 'unhandledrejection';

let installed = false;
let reporting = false;
let previousHandler: ErrorUtilsHandler | null = null;
let rejectionListener: ((event: UnhandledRejectionEventLike) => void) | null = null;

function errorUtils(): ErrorUtilsLike | undefined {
  return (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
}

function supportsEventListeners(target: typeof globalThis): boolean {
  return (
    typeof (target as { addEventListener?: unknown }).addEventListener === 'function' &&
    typeof (target as { removeEventListener?: unknown }).removeEventListener === 'function'
  );
}

/**
 * Forward one failure to the logger without ever letting the forwarder itself
 * become the failure. The guard covers synchronous re-entry (reporter throws →
 * our rejection listener runs → reporter throws again).
 */
function report(message: string, error: unknown, data?: Record<string, unknown>): void {
  if (reporting) return;
  reporting = true;
  try {
    logger.error(message, error, data);
  } catch {
    // Dropping one log line is preferable to an error loop.
  } finally {
    reporting = false;
  }
}

/** `unhandledrejection`: an async failure nobody awaited. Chained by default. */
function handleUnhandledRejection(event: UnhandledRejectionEventLike): void {
  const reason = event?.reason ?? 'unhandled promise rejection';
  report(
    '[global] Unhandled promise rejection',
    reason instanceof Error ? reason : String(reason),
    { source: UNHANDLED_REJECTION },
  );
  // Deliberately no preventDefault(): RN/web default logging still happens.
}

/**
 * Install the global handlers. Idempotent: call from module scope of the root
 * layout (and anywhere else that boots before React). Returns `true` when this
 * call is the one that installed them.
 */
export function installGlobalErrorHandlers(): boolean {
  if (installed) return false;
  installed = true;

  const utils = errorUtils();
  if (utils?.setGlobalHandler) {
    previousHandler = utils.getGlobalHandler?.() ?? null;
    utils.setGlobalHandler((error, isFatal) => {
      report('[global] Uncaught error', error, { isFatal: !!isFatal });
      // Chain: RN's original handler keeps RedBox / crash-on-fatal behaviour.
      previousHandler?.(error, isFatal);
    });
  }

  if (supportsEventListeners(globalThis)) {
    rejectionListener = handleUnhandledRejection;
    globalThis.addEventListener(UNHANDLED_REJECTION, rejectionListener as unknown as EventListener);
  }

  return true;
}

/**
 * Undo `installGlobalErrorHandlers()`: restore the previous `ErrorUtils` handler
 * and detach the rejection listener.
 *
 * Exported for tests (a leaked global listener changes the behaviour of the
 * suites that run after it) and for a full app teardown. The next `install()`
 * after a reset is treated as a first install again.
 */
export function resetGlobalErrorHandlers(): void {
  if (rejectionListener && supportsEventListeners(globalThis)) {
    globalThis.removeEventListener(
      UNHANDLED_REJECTION,
      rejectionListener as unknown as EventListener,
    );
  }
  rejectionListener = null;

  const utils = errorUtils();
  if (previousHandler && utils?.setGlobalHandler) {
    utils.setGlobalHandler(previousHandler);
  }
  previousHandler = null;

  installed = false;
  reporting = false;
}

/** True while the handlers are installed (test/debug introspection). */
export function areGlobalErrorHandlersInstalled(): boolean {
  return installed;
}
