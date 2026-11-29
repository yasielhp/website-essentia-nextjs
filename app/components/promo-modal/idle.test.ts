import { describe, expect, test } from "bun:test";
import {
  IDLE_FALLBACK_MS,
  IDLE_TIMEOUT_MS,
  whenIdle,
  whenPageIdle,
  type PageScope,
} from "./idle";

/** Waiting for the page to load and the browser to be idle, with the browser's parts handed in. */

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

  test("a browser without it (Safari) gets a SHORT timer, and it can be cancelled", () => {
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
    expect(IDLE_FALLBACK_MS).toBeLessThanOrEqual(500);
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

/** A page the test loads and idles by hand. */
function page(options: { loaded: boolean; idleCallback: boolean }) {
  let loaded = options.loaded;
  const onLoad: (() => void)[] = [];
  const idle: { callback: () => void; handle: number }[] = [];
  const timers: { callback: () => void; ms: number; handle: number }[] = [];
  const log: string[] = [];
  const scope: PageScope = {
    ...(options.idleCallback
      ? {
          requestIdleCallback: (callback: () => void) => {
            const handle = idle.length + 1;
            idle.push({ callback, handle });
            return handle;
          },
          cancelIdleCallback: (handle: number) => {
            log.push(`cancelIdle ${handle}`);
            const at = idle.findIndex((item) => item.handle === handle);
            if (at >= 0) idle.splice(at, 1);
          },
        }
      : {}),
    setTimeout: (callback, ms) => {
      const handle = timers.length + 1;
      timers.push({ callback, ms, handle });
      return handle;
    },
    clearTimeout: (handle) => {
      log.push(`clearTimeout ${handle}`);
      const at = timers.findIndex((item) => item.handle === handle);
      if (at >= 0) timers.splice(at, 1);
    },
    loaded: () => loaded,
    onLoad: (callback) => {
      onLoad.push(callback);
      return () => {
        log.push("offLoad");
        const at = onLoad.indexOf(callback);
        if (at >= 0) onLoad.splice(at, 1);
      };
    },
  };
  return {
    scope,
    log,
    idle,
    timers,
    onLoad,
    load: () => {
      loaded = true;
      [...onLoad].forEach((callback) => callback());
    },
  };
}

describe("waiting for the page to load, and then for idle", () => {
  test("a page that has not loaded waits for the load first: nothing is asked of the browser's idle yet", () => {
    const p = page({ loaded: false, idleCallback: true });
    let ran = 0;
    whenPageIdle(() => ran++, p.scope);
    expect(p.onLoad).toHaveLength(1);
    expect(p.idle).toHaveLength(0);
    expect(ran).toBe(0);

    p.load();
    expect(p.idle).toHaveLength(1);
    expect(ran).toBe(0);
    p.idle[0]!.callback();
    expect(ran).toBe(1);
  });

  test("a page that has loaded goes straight to idle", () => {
    const p = page({ loaded: true, idleCallback: true });
    let ran = 0;
    whenPageIdle(() => ran++, p.scope);
    expect(p.onLoad).toHaveLength(0);
    expect(p.idle).toHaveLength(1);
    p.idle[0]!.callback();
    expect(ran).toBe(1);
  });

  test("Safari: a short timer AFTER the load, not a bare timer counted from the start", () => {
    const p = page({ loaded: false, idleCallback: false });
    let ran = 0;
    whenPageIdle(() => ran++, p.scope);
    expect(p.timers).toHaveLength(0);
    p.load();
    expect(p.timers).toHaveLength(1);
    expect(p.timers[0]!.ms).toBe(IDLE_FALLBACK_MS);
    p.timers[0]!.callback();
    expect(ran).toBe(1);
  });

  test("cancelled before the load: it stops waiting for it, and never runs even if the load comes", () => {
    const p = page({ loaded: false, idleCallback: true });
    let ran = 0;
    const cancel = whenPageIdle(() => ran++, p.scope);
    cancel();
    expect(p.log).toContain("offLoad");
    p.load();
    expect(p.idle).toHaveLength(0);
    expect(ran).toBe(0);
  });

  test("cancelled while idle is pending: the idle callback is cancelled and cannot run", () => {
    const p = page({ loaded: true, idleCallback: true });
    let ran = 0;
    const cancel = whenPageIdle(() => ran++, p.scope);
    const pending = p.idle[0]!;
    cancel();
    expect(p.log).toEqual([`cancelIdle ${pending.handle}`]);
    // A browser that ignored the cancel would still run it: the wrapper refuses.
    pending.callback();
    expect(ran).toBe(0);
  });

  test("cancelled while the Safari timer is pending: the timer is cleared", () => {
    const p = page({ loaded: true, idleCallback: false });
    let ran = 0;
    const cancel = whenPageIdle(() => ran++, p.scope);
    expect(p.timers).toHaveLength(1);
    const pending = p.timers[0]!;
    cancel();
    expect(p.log).toEqual([`clearTimeout ${pending.handle}`]);
    pending.callback();
    expect(ran).toBe(0);
  });

  test("cancelled after the load but before idle: the wait for the load is over and the idle is cancelled", () => {
    const p = page({ loaded: false, idleCallback: true });
    let ran = 0;
    const cancel = whenPageIdle(() => ran++, p.scope);
    p.load();
    cancel();
    expect(p.log.some((entry) => entry.startsWith("cancelIdle"))).toBe(true);
    expect(ran).toBe(0);
  });
});
