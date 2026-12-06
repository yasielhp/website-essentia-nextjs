import { createPoller, type Poller, type PollOutcome } from "./poller";
import { shouldCue } from "./unread-cue";

/**
 * The two numbers of the menu (her unread messages, and the conversations
 * waiting for an answer), kept in ONE place for the whole page.
 *
 * The sidebar and the phone's drawer each draw the counter, so two components
 * ask for it at once; they share one store and ONE timer: the first to
 * subscribe starts it, the last to leave stops it. Reading is a small route
 * that answers two numbers (`/api/dashboard/whatsapp/summary`), on the same
 * rules as the rest of the screen (one request at a time, nothing while the
 * tab is hidden, backoff on errors, a refusal ends it).
 *
 * The cue is decided here, from what the store has seen: when the unread
 * total goes UP between two readings (`shouldCue`), never on the first one.
 *
 * Built with everything it touches handed in, so it can be tested without a
 * browser; `counts-browser.ts` is the instance the page uses.
 */

export type Counts = { unread: number | null; unanswered: number | null };

/** What a reading answers: the two numbers, or the reason there are none. */
export type CountsRead =
  | { ok: true; value: { unread: number; unanswered: number } }
  | { ok: false; error: string };

export type CountsStoreDeps = {
  read: () => Promise<CountsRead>;
  /** Called when the unread total goes up. */
  cue: () => void;
  intervalMs: number;
  isHidden: () => boolean;
  setTimer: (callback: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  /** Tells when the page is shown or hidden; returns how to stop listening. */
  listenVisibility: (callback: () => void) => () => void;
};

const EMPTY: Counts = { unread: null, unanswered: null };

export function createCountsStore(deps: CountsStoreDeps) {
  const listeners = new Set<() => void>();
  let snapshot: Counts = EMPTY;
  let poller: Poller | null = null;
  let unlisten: (() => void) | null = null;

  const emit = () => {
    for (const listener of [...listeners]) listener();
  };

  async function run(): Promise<PollOutcome> {
    const result = await deps.read();
    if (!result.ok) return result.error === "forbidden" ? "stop" : "retry";
    const previous = snapshot.unread;
    const next = result.value;
    if (previous !== next.unread || snapshot.unanswered !== next.unanswered) {
      // A new object only when something changed, so a store that is read
      // twice in a render answers the same thing.
      snapshot = { unread: next.unread, unanswered: next.unanswered };
      emit();
    }
    if (shouldCue(previous, next.unread)) deps.cue();
    return "ok";
  }

  function start() {
    poller = createPoller({
      run,
      intervalMs: deps.intervalMs,
      isHidden: deps.isHidden,
      setTimer: deps.setTimer,
      clearTimer: deps.clearTimer,
    });
    const own = poller;
    unlisten = deps.listenVisibility(() => own.visibilityChanged());
    own.start();
  }

  function stop() {
    poller?.stop();
    poller = null;
    unlisten?.();
    unlisten = null;
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    getSnapshot: (): Counts => snapshot,
    /** Reads now (after the team marked something read, say). Nothing when nobody is watching. */
    refresh(): void {
      poller?.trigger();
    },
    /** For tests: whether a timer chain exists. */
    active: () => poller !== null,
  };
}

export type CountsStore = ReturnType<typeof createCountsStore>;
