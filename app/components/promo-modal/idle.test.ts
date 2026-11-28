import { describe, expect, test } from "bun:test";
import { IDLE_FALLBACK_MS, IDLE_TIMEOUT_MS, whenIdle } from "./idle";

describe("waiting for the browser to be idle", () => {
  test("uses requestIdleCallback with a timeout, so a page that is never quiet still gets its window", () => {
    const calls: unknown[] = [];
    const cancelled: number[] = [];
    let ran = 0;
    const cancel = whenIdle(() => ran++, {
      requestIdleCallback: (callback, options) => {
        calls.push(options);
        callback();
        return 7;
      },
      cancelIdleCallback: (handle) => cancelled.push(handle),
      setTimeout: () => {
        throw new Error("not this one");
      },
      clearTimeout: () => {},
    });
    expect(ran).toBe(1);
    expect(calls).toEqual([{ timeout: IDLE_TIMEOUT_MS }]);
    cancel();
    expect(cancelled).toEqual([7]);
  });

  test("a browser without it (Safari) gets a timer, and it can be cancelled", () => {
    const timers: { ms: number; handle: number }[] = [];
    const cleared: number[] = [];
    const cancel = whenIdle(() => {}, {
      setTimeout: (_callback, ms) => {
        timers.push({ ms, handle: 9 });
        return 9;
      },
      clearTimeout: (handle) => cleared.push(handle),
    });
    expect(timers).toEqual([{ ms: IDLE_FALLBACK_MS, handle: 9 }]);
    cancel();
    expect(cleared).toEqual([9]);
  });

  test("it never runs on its own: what is asked for happens only when the browser says so", () => {
    let ran = 0;
    whenIdle(() => ran++, {
      requestIdleCallback: () => 1,
      setTimeout: () => 0,
      clearTimeout: () => {},
    });
    expect(ran).toBe(0);
  });
});
