/**
 * Runs `run` once the browser has nothing better to do, so the promotional
 * window's code is fetched after the page is interactive and never competes
 * with its first paint or its first input (LCP, CLS and INP are untouched).
 * Returns what cancels it.
 *
 * `requestIdleCallback` with a timeout, so a page that is never quiet still
 * gets its window; Safari does not have it, and falls back to a timer. `scope`
 * is a parameter so a test can hand over one that has it and one that does not.
 */
export const IDLE_TIMEOUT_MS = 3_000;
export const IDLE_FALLBACK_MS = 1_500;

type IdleScope = {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout: number },
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
};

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
