/**
 * The timer that keeps the inbox fresh: PURE, with the clock and the page's
 * visibility handed in, so what it decides can be tested without a browser.
 *
 * The rules, each of them there because the screen is open all day:
 *
 *  - ONE REQUEST AT A TIME. The next one is scheduled only after the last has
 *    answered (a chain of timeouts, never an interval), so a slow server is
 *    never given a queue of polls, and `trigger()` while one is running is
 *    ignored: the running one is already the fresh read.
 *  - NOTHING WHILE THE TAB IS HIDDEN. When the timer fires on a hidden page it
 *    does not run and does not schedule another; the page coming back
 *    (`visibilityChanged()`) runs at once, so a tab left in the background
 *    shows the latest the moment it is looked at, and costs nothing meanwhile.
 *  - BACKOFF ON FAILURE. After an error the wait doubles each time, up to
 *    `maxBackoffMs`, and a success puts it back at the base. A server that is
 *    struggling is not hammered by every open tab.
 *  - A REFUSAL ENDS IT. When a poll says `stop` (the session ended, or this
 *    account may not read the inbox) no other is scheduled: asking again every
 *    few seconds would only burn the session's refresh.
 *  - STOPPED MEANS STOPPED. `stop()` clears the timer, and a poll that was
 *    already running when it was called is not followed by another.
 */

/** What one poll tells the timer. */
export type PollOutcome = "ok" | "retry" | "stop";

export type PollerDeps = {
  run: () => Promise<PollOutcome>;
  /** The wait after a success. */
  intervalMs: number;
  /** The longest wait after failures; 60 seconds by default. */
  maxBackoffMs?: number;
  isHidden: () => boolean;
  setTimer: (callback: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
};

export type Poller = {
  /** Starts the chain: the first poll happens now. A started poller is left alone. */
  start(): void;
  /** Ends the chain for good. */
  stop(): void;
  /** Reads now, unless a read is already running or the poller is stopped (a hidden page reads too: somebody asked). */
  trigger(): void;
  /** Tells the poller the page was shown or hidden. */
  visibilityChanged(): void;
  /** For tests and for the screen: what it is doing. */
  state(): {
    running: boolean;
    waiting: boolean;
    paused: boolean;
    stopped: boolean;
    failures: number;
  };
};

export const DEFAULT_MAX_BACKOFF_MS = 60_000;

/** The wait before the next poll: the base, doubled for each failure in a row, never past the cap. */
export function nextDelay(
  intervalMs: number,
  failures: number,
  maxBackoffMs = DEFAULT_MAX_BACKOFF_MS,
): number {
  if (failures <= 0) return intervalMs;
  // 2 ** 20 is already past any cap: no need for an exact power of a long run.
  const factor = 2 ** Math.min(failures, 20);
  return Math.min(Math.max(intervalMs, maxBackoffMs), intervalMs * factor);
}

export function createPoller(deps: PollerDeps): Poller {
  const cap = deps.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  let timer: unknown = null;
  let running = false;
  let started = false;
  let stopped = false;
  let paused = false;
  let failures = 0;

  const clear = () => {
    if (timer !== null) {
      deps.clearTimer(timer);
      timer = null;
    }
  };

  const schedule = () => {
    clear();
    if (stopped) return;
    timer = deps.setTimer(
      () => {
        timer = null;
        if (stopped) return;
        if (deps.isHidden()) {
          // Nothing while hidden, and nothing scheduled: showing the page
          // starts it again.
          paused = true;
          return;
        }
        void poll();
      },
      nextDelay(deps.intervalMs, failures, cap),
    );
  };

  async function poll(): Promise<void> {
    if (stopped || running) return;
    clear();
    paused = false;
    running = true;
    let outcome: PollOutcome;
    try {
      outcome = await deps.run();
    } catch {
      outcome = "retry";
    } finally {
      running = false;
    }
    if (stopped) return;
    if (outcome === "stop") {
      stopped = true;
      clear();
      return;
    }
    failures = outcome === "ok" ? 0 : failures + 1;
    schedule();
  }

  return {
    start() {
      if (started) return;
      started = true;
      void poll();
    },
    stop() {
      stopped = true;
      clear();
    },
    trigger() {
      void poll();
    },
    visibilityChanged() {
      if (stopped || running) return;
      if (deps.isHidden()) return;
      // Back in view: a paused poller reads now; one that is only waiting
      // for its timer keeps its schedule.
      if (paused) void poll();
    },
    state: () => ({
      running,
      waiting: timer !== null,
      paused,
      stopped,
      failures,
    }),
  };
}
