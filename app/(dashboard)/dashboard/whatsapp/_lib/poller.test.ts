import { describe, expect, test } from "bun:test";
import {
  createPoller,
  nextDelay,
  type PollOutcome,
  type PollerDeps,
} from "./poller";

/**
 * The timer of the inbox, with a clock the test winds by hand: one request at
 * a time, nothing while the tab is hidden, backoff on failure, a refusal ends
 * it, and stopped means stopped.
 */

function harness(
  outcomes: (PollOutcome | "throw" | "hang")[],
  over: Partial<PollerDeps> = {},
) {
  let hidden = false;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  let now = 0;
  const waits: number[] = [];
  let runs = 0;
  const gates: (() => void)[] = [];

  const poller = createPoller({
    intervalMs: 10_000,
    isHidden: () => hidden,
    setTimer: (callback, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, callback });
      waits.push(ms);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
    },
    run: async () => {
      runs += 1;
      const next = outcomes.shift() ?? "ok";
      if (next === "throw") throw new Error("network");
      if (next === "hang") {
        await new Promise<void>((resolve) => gates.push(resolve));
        return "ok";
      }
      return next;
    },
    ...over,
  });

  /** Winds the clock forward and fires what is due, letting each poll settle. */
  const advance = async (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id);
        timer.callback();
      }
    }
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };

  return {
    poller,
    advance,
    settle,
    waits,
    gates,
    runs: () => runs,
    timers: () => timers.size,
    hide: (value: boolean) => {
      hidden = value;
    },
  };
}

describe("the delay", () => {
  test("the base after a success, doubled for each failure, never past the cap", () => {
    expect(nextDelay(10_000, 0)).toBe(10_000);
    expect(nextDelay(10_000, 1)).toBe(20_000);
    expect(nextDelay(10_000, 2)).toBe(40_000);
    expect(nextDelay(10_000, 3)).toBe(60_000);
    expect(nextDelay(10_000, 50)).toBe(60_000);
    // A base longer than the cap is never cut below itself.
    expect(nextDelay(90_000, 0)).toBe(90_000);
    expect(nextDelay(90_000, 2)).toBe(90_000);
  });
});

describe("the chain", () => {
  test("reads at once when started, then waits the interval after each answer", async () => {
    const h = harness(["ok", "ok", "ok"]);
    h.poller.start();
    await h.settle();
    expect(h.runs()).toBe(1);
    expect(h.waits).toEqual([10_000]);
    await h.advance(9_999);
    expect(h.runs()).toBe(1);
    await h.advance(1);
    expect(h.runs()).toBe(2);
    expect(h.waits).toEqual([10_000, 10_000]);
  });

  test("starting twice reads once", async () => {
    const h = harness(["ok"]);
    h.poller.start();
    h.poller.start();
    await h.settle();
    expect(h.runs()).toBe(1);
  });

  test("never two reads at once: a trigger while one runs is ignored, and the next is scheduled only after the answer", async () => {
    const h = harness(["hang", "ok"]);
    h.poller.start();
    await h.settle();
    expect(h.poller.state().running).toBe(true);
    expect(h.timers()).toBe(0);
    h.poller.trigger();
    h.poller.trigger();
    await h.settle();
    expect(h.runs()).toBe(1);
    h.gates[0]!();
    await h.settle();
    expect(h.poller.state().running).toBe(false);
    expect(h.timers()).toBe(1);
  });

  test("a trigger reads now and the schedule starts over from its answer", async () => {
    const h = harness(["ok", "ok", "ok"]);
    h.poller.start();
    await h.settle();
    await h.advance(4_000);
    h.poller.trigger();
    await h.settle();
    expect(h.runs()).toBe(2);
    // One timer, not two: the old one was cleared.
    expect(h.timers()).toBe(1);
  });
});

describe("failures", () => {
  test("the wait doubles for each failure in a row and goes back after a success", async () => {
    const h = harness(["retry", "throw", "retry", "retry", "ok", "ok"]);
    h.poller.start();
    await h.settle();
    for (let i = 0; i < 5; i += 1) await h.advance(60_000);
    expect(h.waits.slice(0, 6)).toEqual([
      20_000, 40_000, 60_000, 60_000, 10_000, 10_000,
    ]);
    expect(h.poller.state().failures).toBe(0);
  });

  test("a poll that throws is a failure, not the end of the chain", async () => {
    const h = harness(["throw", "ok"]);
    h.poller.start();
    await h.settle();
    expect(h.poller.state()).toMatchObject({ failures: 1, stopped: false });
    expect(h.timers()).toBe(1);
  });
});

describe("a refusal and stopping", () => {
  test("`stop` ends the chain: nothing is scheduled and nothing reads again", async () => {
    const h = harness(["stop", "ok"]);
    h.poller.start();
    await h.settle();
    expect(h.poller.state().stopped).toBe(true);
    expect(h.timers()).toBe(0);
    h.poller.trigger();
    await h.advance(120_000);
    expect(h.runs()).toBe(1);
  });

  test("stop() clears the timer and a read already running is not followed by another", async () => {
    const h = harness(["ok", "hang"]);
    h.poller.start();
    await h.settle();
    await h.advance(10_000);
    expect(h.poller.state().running).toBe(true);
    h.poller.stop();
    h.gates[0]!();
    await h.settle();
    expect(h.timers()).toBe(0);
    await h.advance(120_000);
    expect(h.runs()).toBe(2);
  });
});

describe("a hidden tab", () => {
  test("a timer that fires on a hidden page reads nothing and schedules nothing; showing the page reads now", async () => {
    const h = harness(["ok", "ok", "ok"]);
    h.poller.start();
    await h.settle();
    h.hide(true);
    await h.advance(10_000);
    expect(h.runs()).toBe(1);
    expect(h.timers()).toBe(0);
    expect(h.poller.state().paused).toBe(true);
    // Hiding again, or a visibility change while still hidden, does nothing.
    h.poller.visibilityChanged();
    await h.settle();
    expect(h.runs()).toBe(1);
    h.hide(false);
    h.poller.visibilityChanged();
    await h.settle();
    expect(h.runs()).toBe(2);
    expect(h.timers()).toBe(1);
  });

  test("a page shown while the poller only waits for its timer keeps its schedule: no extra read", async () => {
    const h = harness(["ok", "ok"]);
    h.poller.start();
    await h.settle();
    h.hide(true);
    h.hide(false);
    h.poller.visibilityChanged();
    await h.settle();
    expect(h.runs()).toBe(1);
    expect(h.timers()).toBe(1);
  });

  test("a read somebody asked for (a trigger) is made even when hidden", async () => {
    const h = harness(["ok", "ok"]);
    h.poller.start();
    await h.settle();
    h.hide(true);
    h.poller.trigger();
    await h.settle();
    expect(h.runs()).toBe(2);
  });

  test("showing the page while a read is running does not start another", async () => {
    const h = harness(["hang"]);
    h.poller.start();
    await h.settle();
    h.poller.visibilityChanged();
    await h.settle();
    expect(h.runs()).toBe(1);
  });
});
