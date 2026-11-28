import { describe, expect, test } from "bun:test";
import type { PromoReply } from "@/lib/promo/response";
import { CONSENT_GRACE_MS, type ConsentGate } from "./decide";
import { createDismissals } from "./dismissals";
import { createPageView } from "./page-view";
import {
  startPromoScheduler,
  type ScheduleEnv,
  type ScheduleInput,
} from "./schedule";

/**
 * WHEN the window opens, run for real with a clock, timers and a document that
 * the test moves by hand: the delay since the page loaded, the cookie notice and
 * the moment after it, a hidden tab, her typing, once per page view, and that
 * nothing is left running when it stops.
 */

const VERSION = "9cf0b4a2d78a419c";
const reply = (over: Partial<Extract<PromoReply, { show: true }>> = {}) =>
  ({
    show: true,
    version: VERSION,
    delayMs: 5000,
    code: "BIENVENIDA10",
    discount: { type: "percent", value: 10 },
    href: null,
    text: { eyebrow: "", title: "T", body: "", button: "B" },
    ...over,
  }) as Extract<PromoReply, { show: true }>;

const ANSWERED: ConsentGate = { answered: true, answeredAtMs: null };
const WAITING: ConsentGate = { answered: false, answeredAtMs: null };

type Active = Parameters<
  ScheduleEnv["document"]["activeElement"] extends infer T
    ? (x: T) => void
    : never
>[0];

/** A world the test moves: milliseconds since load, the timers, the tab, the listeners. */
function world(
  options: {
    now?: number;
    epoch?: number;
    dismissed?: string[];
    pageView?: ReturnType<typeof createPageView>;
  } = {},
) {
  let now = options.now ?? 0;
  const epoch = { at: options.epoch ?? 1_800_000_000_000 };
  let nextHandle = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const listeners = new Set<() => void>();
  const document = {
    visibilityState: "visible",
    activeElement: null as Active,
    addEventListener: (_type: "visibilitychange", fn: () => void) => {
      listeners.add(fn);
    },
    removeEventListener: (_type: "visibilitychange", fn: () => void) => {
      listeners.delete(fn);
    },
  };
  const pageView = options.pageView ?? createPageView();
  const env: ScheduleEnv = {
    now: () => now,
    epochNow: () => epoch.at + now,
    setTimeout: (run, ms) => {
      const handle = nextHandle++;
      timers.set(handle, { at: now + ms, run });
      return handle;
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number);
    },
    document,
    dismissals: { all: () => options.dismissed ?? [] },
    pageView,
  };
  /** Moves the clock, running every timer that comes due, in order. */
  function advance(ms: number) {
    const target = now + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = Math.max(now, due[1].at);
      due[1].run();
    }
    now = target;
  }
  return {
    env,
    document,
    pageView,
    timers,
    listeners,
    advance,
    setNow: (value: number) => {
      now = value;
    },
    tabEvent: () => [...listeners].forEach((fn) => fn()),
  };
}

const input = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  pathname: "/",
  reply: reply(),
  consent: ANSWERED,
  ...over,
});

function run(w: ReturnType<typeof world>, over: Partial<ScheduleInput> = {}) {
  const shown: string[] = [];
  const scheduler = startPromoScheduler(w.env, input(over), (version) =>
    shown.push(version),
  );
  return { scheduler, shown };
}

describe("the delay", () => {
  test("the first look is on a timer, never inside the caller's own turn", () => {
    const w = world({ now: 10_000 });
    const { shown } = run(w);
    expect(shown).toEqual([]);
    w.advance(0);
    expect(shown).toEqual([VERSION]);
  });

  test("opens when the delay since the page loaded has passed, not before and not later", () => {
    const w = world();
    const { shown } = run(w);
    w.advance(4999);
    expect(shown).toEqual([]);
    w.advance(1);
    expect(shown).toEqual([VERSION]);
  });

  test("counted from the page load: a scheduler started late opens at once if the delay is already over", () => {
    const w = world({ now: 8000 });
    const { shown } = run(w);
    w.advance(0);
    expect(shown).toEqual([VERSION]);
  });
});

describe("once per page view", () => {
  test("opens, marks the page view, and stops: no timer and no listener left", () => {
    const w = world({ now: 6000 });
    const { shown } = run(w);
    w.advance(0);
    expect(shown).toEqual([VERSION]);
    expect(w.pageView.shown()).toBe(true);
    expect(w.timers.size).toBe(0);
    expect(w.listeners.size).toBe(0);
  });

  test("nothing after it can open a second: not the tab coming back, not an update, not a second scheduler on the same page view", () => {
    const w = world({ now: 6000 });
    const { scheduler, shown } = run(w);
    w.advance(0);
    w.tabEvent();
    scheduler.update(input());
    w.advance(10_000);
    expect(shown).toEqual([VERSION]);

    // The component was unmounted and mounted again (she left the booking flow).
    const again = world({ now: 9000, pageView: w.pageView });
    const second = run(again);
    again.advance(10_000);
    expect(second.shown).toEqual([]);
    expect(again.timers.size).toBe(0);
  });

  test("a version she closed never opens, whatever else is in order", () => {
    const w = world({ now: 6000, dismissed: ["x", VERSION] });
    const { shown } = run(w);
    w.advance(10_000);
    expect(shown).toEqual([]);
    expect(w.pageView.shown()).toBe(false);
  });
});

describe("the cookie notice", () => {
  test("unanswered: it waits with nothing scheduled, and opens when she answers (the update the component sends when it changes)", () => {
    const w = world({ now: 6000 });
    const { scheduler, shown } = run(w, { consent: WAITING });
    w.advance(60_000);
    expect(shown).toEqual([]);
    // Nothing polls for it: an event will say.
    expect(w.timers.size).toBe(0);

    scheduler.update(input({ consent: ANSWERED }));
    w.advance(0);
    expect(shown).toEqual([VERSION]);
  });

  test("a moment after she answers: it opens CONSENT_GRACE_MS after her click, not on it", () => {
    const w = world({ now: 6000 });
    const answeredAt = w.env.epochNow();
    const { shown } = run(w, {
      consent: { answered: true, answeredAtMs: answeredAt },
    });
    w.advance(CONSENT_GRACE_MS - 1);
    expect(shown).toEqual([]);
    w.advance(1);
    expect(shown).toEqual([VERSION]);
  });

  test("an answer from a past visit has no moment to wait for", () => {
    const w = world({ now: 6000 });
    const { shown } = run(w, {
      consent: { answered: true, answeredAtMs: w.env.epochNow() - 86_400_000 },
    });
    w.advance(0);
    expect(shown).toEqual([VERSION]);
  });
});

describe("the tab", () => {
  test("hidden: nothing, and nothing polls; it opens when the tab is seen again", () => {
    const w = world({ now: 6000 });
    w.document.visibilityState = "hidden";
    const { shown } = run(w);
    w.advance(30_000);
    expect(shown).toEqual([]);
    expect(w.timers.size).toBe(0);

    w.document.visibilityState = "visible";
    w.tabEvent();
    w.advance(0);
    expect(shown).toEqual([VERSION]);
  });

  test("the listener is taken off when it stops", () => {
    const w = world();
    const { scheduler } = run(w);
    expect(w.listeners.size).toBe(1);
    scheduler.stop();
    expect(w.listeners.size).toBe(0);
  });
});

describe("while she types", () => {
  test("it waits and looks again every second, and opens when she is not in a field any more", () => {
    const w = world({ now: 6000 });
    w.document.activeElement = { tagName: "INPUT", type: "email" };
    const { shown } = run(w);
    w.advance(0);
    expect(shown).toEqual([]);
    expect(w.timers.size).toBe(1);

    w.advance(1000);
    w.advance(1000);
    expect(shown).toEqual([]);

    w.document.activeElement = { tagName: "BUTTON" };
    w.advance(1000);
    expect(shown).toEqual([VERSION]);
  });

  test("a text area and an editable element count too", () => {
    for (const element of [
      { tagName: "TEXTAREA" },
      { tagName: "DIV", isContentEditable: true },
    ]) {
      const w = world({ now: 6000 });
      w.document.activeElement = element;
      const { shown } = run(w);
      w.advance(5000);
      expect(shown).toEqual([]);
    }
  });
});

describe("the page", () => {
  test("never on an excluded page, and opens when she moves to one that may", () => {
    const w = world({ now: 6000 });
    const { scheduler, shown } = run(w, { pathname: "/es/reserva" });
    w.advance(60_000);
    expect(shown).toEqual([]);
    expect(w.pageView.shown()).toBe(false);

    scheduler.update(input({ pathname: "/es/nosotros" }));
    w.advance(0);
    expect(shown).toEqual([VERSION]);
  });

  test("and the other way: a page that stops being allowed holds it back", () => {
    const w = world({ now: 0 });
    const { scheduler, shown } = run(w);
    w.advance(2000);
    scheduler.update(input({ pathname: "/booking" }));
    w.advance(10_000);
    expect(shown).toEqual([]);
  });
});

describe("stopping", () => {
  test("a scheduler that is stopped leaves nothing that can fire: its pending timer is cleared", () => {
    const w = world();
    const { scheduler, shown } = run(w);
    w.advance(0);
    expect(w.timers.size).toBe(1);
    scheduler.stop();
    expect(w.timers.size).toBe(0);
    w.advance(60_000);
    expect(shown).toEqual([]);
    expect(w.pageView.shown()).toBe(false);
  });

  test("stopping twice is harmless, and an update after it is ignored", () => {
    const w = world({ now: 6000 });
    const { scheduler, shown } = run(w);
    scheduler.stop();
    scheduler.stop();
    scheduler.update(input());
    w.advance(10_000);
    expect(shown).toEqual([]);
    expect(w.timers.size).toBe(0);
  });

  test("looking again never leaves two timers pending: the one before is cleared", () => {
    const w = world();
    const { scheduler, shown } = run(w);
    w.advance(0);
    expect(w.timers.size).toBe(1);
    for (let i = 0; i < 5; i++) scheduler.update(input());
    expect(w.timers.size).toBe(1);
    w.advance(5000);
    expect(shown).toEqual([VERSION]);
  });
});

describe("when the storage cannot keep what she closed", () => {
  test("the visit's own memory holds it: the window she closed does not come back on the next page", () => {
    const blocked = createDismissals(() => {
      throw new Error("site data blocked");
    });
    expect(blocked.add(VERSION, "closed")).toBe(false);

    const w = world({ now: 6000 });
    w.env.dismissals = blocked;
    const { shown } = run(w);
    w.advance(10_000);
    expect(shown).toEqual([]);
  });
});
