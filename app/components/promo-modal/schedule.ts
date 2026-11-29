import type { PromoReply } from "@/lib/promo/response";
import {
  isTextEntry,
  msSinceConsent,
  promoVerdict,
  type ConsentGate,
} from "./decide";
import { pageDismissals, type Dismissals } from "./dismissals";
import { pageView, type PageView } from "./page-view";

/**
 * WHEN the window opens, as one function with everything it touches handed in:
 * the clock, the timers, the document, the memory of what was closed and the
 * once-per-page-view flag. The component only supplies the browser's own and
 * says what to do when it is time (`onShow`); every decision is `decide.ts`'s
 * (`promoVerdict`), so a rule is in one place and this file is the loop around
 * it: look, and if the answer is "wait N ms" look again then, and if it is
 * "wait for something" (the cookie notice, the tab) look again when that moves.
 *
 * What it does, and what each part is for:
 *  - the first look is a timer of 0 ms, not a synchronous call, so starting a
 *    scheduler never opens the window inside the caller's own turn;
 *  - one pending timer at most: every look clears the one before it, and
 *    `stop()` clears the last, so nothing fires after the window was left;
 *  - a tab that comes back to the front is looked at when it does
 *    (`visibilitychange`), and the listener is removed with `stop()`;
 *  - `update(input)` is for what changed outside (the cookie notice was
 *    answered, she moved to another page): it looks again, on a 0 ms timer;
 *  - when it is time, `pageView.markShown()` BEFORE `onShow`, then it stops
 *    itself: nothing it does can open a second window in this page view.
 */

export type ScheduleDocument = {
  visibilityState: string;
  activeElement: Parameters<typeof isTextEntry>[0];
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
};

export type ScheduleEnv = {
  /** Milliseconds since the page loaded (`performance.now()`). */
  now(): number;
  /** Epoch milliseconds (`Date.now()`): the cookie notice's own time is one. */
  epochNow(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  document: ScheduleDocument;
  dismissals: Pick<Dismissals, "all">;
  pageView: PageView;
};

export type ScheduleInput = {
  pathname: string | null | undefined;
  reply: PromoReply;
  consent: ConsentGate;
};

export type PromoScheduler = {
  /** Something outside changed: look again. Ignored once it has stopped. */
  update(input: ScheduleInput): void;
  /** Stops for good: no timer left, no listener left. */
  stop(): void;
};

export function startPromoScheduler(
  env: ScheduleEnv,
  input: ScheduleInput,
  onShow: (version: string) => void,
): PromoScheduler {
  let current = input;
  let timer: unknown;
  let stopped = false;

  const cancelTimer = () => {
    if (timer !== undefined) env.clearTimeout(timer);
    timer = undefined;
  };

  const evaluate = () => {
    if (stopped) return;
    cancelTimer();
    const verdict = promoVerdict({
      pathname: current.pathname,
      reply: current.reply,
      consentAnswered: current.consent.answered,
      msSinceConsent: msSinceConsent(current.consent, env.epochNow()),
      dismissed: env.dismissals.all(),
      sinceLoadMs: env.now(),
      tabVisible: env.document.visibilityState === "visible",
      typing: isTextEntry(env.document.activeElement),
      shownThisPageView: env.pageView.shown(),
    });
    if (verdict.kind === "show") {
      env.pageView.markShown();
      stop();
      onShow(verdict.version);
    } else if (verdict.kind === "wait" && verdict.retryInMs !== undefined) {
      timer = env.setTimeout(evaluate, verdict.retryInMs);
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelTimer();
    env.document.removeEventListener("visibilitychange", evaluate);
  };

  env.document.addEventListener("visibilitychange", evaluate);
  timer = env.setTimeout(evaluate, 0);

  return {
    update(next) {
      if (stopped) return;
      current = next;
      cancelTimer();
      timer = env.setTimeout(evaluate, 0);
    },
    stop,
  };
}

/** The browser's own. Only called in the browser, by the window's component. */
export function browserScheduleEnv(): ScheduleEnv {
  return {
    now: () => performance.now(),
    epochNow: () => Date.now(),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
    document: {
      get visibilityState() {
        return document.visibilityState;
      },
      get activeElement() {
        return document.activeElement as HTMLElement | null;
      },
      addEventListener: (type, listener) =>
        document.addEventListener(type, listener),
      removeEventListener: (type, listener) =>
        document.removeEventListener(type, listener),
    },
    dismissals: pageDismissals,
    pageView,
  };
}
