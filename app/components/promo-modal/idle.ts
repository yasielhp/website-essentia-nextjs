/**
 * Runs `run` once the page has loaded AND the browser has nothing better to do,
 * so the promotional window's request and code come after the page is
 * interactive and never compete with its first paint or its first input (LCP,
 * CLS and INP are untouched). Returns what cancels it, at whatever stage.
 *
 *  - Not loaded yet: waits for the window's `load` event first. An idle browser
 *    in the middle of loading is not an idle page.
 *  - Then `requestIdleCallback` with a timeout, so a page that is never quiet
 *    still gets its window.
 *  - Safari has no `requestIdleCallback`: a short timer after the load, not a
 *    long one counted from the start.
 *
 * The scope is a parameter so a test can hand over one that has the idle
 * callback and one that does not, and one that has already loaded and one that
 * has not.
 */
export const IDLE_TIMEOUT_MS = 3_000;
export const IDLE_FALLBACK_MS = 500;

export type IdleScope = {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout: number },
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
};

export type PageScope = IdleScope & {
  /** The page has finished loading (`document.readyState === "complete"`). */
  loaded: () => boolean;
  /** Calls back once when it has; returns what stops waiting. */
  onLoad: (callback: () => void) => () => void;
};

/** Idle, for a page that is already loaded. */
export function whenIdle(
  run: () => void,
  scope: IdleScope = globalThis as unknown as IdleScope,
): () => void {
  if (typeof scope.requestIdleCallback === "function") {
    const handle = scope.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return () => scope.cancelIdleCallback?.(handle);
  }
  const handle = scope.setTimeout(run, IDLE_FALLBACK_MS);
  return () => scope.clearTimeout(handle);
}

/** Loaded and then idle. */
export function whenPageIdle(
  run: () => void,
  scope: PageScope = browserPageScope(),
): () => void {
  let cancelled = false;
  let stopWaiting: (() => void) | null = null;

  const idle = () => {
    if (cancelled) return;
    stopWaiting = whenIdle(() => {
      if (!cancelled) run();
    }, scope);
  };

  if (scope.loaded()) idle();
  else stopWaiting = scope.onLoad(idle);

  return () => {
    cancelled = true;
    stopWaiting?.();
  };
}

/** The browser's own. Only called in the browser. */
export function browserPageScope(): PageScope {
  return {
    requestIdleCallback:
      typeof requestIdleCallback === "function"
        ? (callback, options) => requestIdleCallback(callback, options)
        : undefined,
    cancelIdleCallback:
      typeof cancelIdleCallback === "function"
        ? (handle) => cancelIdleCallback(handle)
        : undefined,
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (handle) => window.clearTimeout(handle),
    loaded: () => document.readyState === "complete",
    onLoad: (callback) => {
      window.addEventListener("load", callback, { once: true });
      return () => window.removeEventListener("load", callback);
    },
  };
}
